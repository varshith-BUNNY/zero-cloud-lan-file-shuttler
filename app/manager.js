const path = require('path');
const fs = require('fs-extra');
const PeerDiscovery = require('../kernel/discovery');
const FileTransfer = require('../kernel/transfer');
const HotspotManager = require('../kernel/hotspot');
const Catalog = require('./catalog');

class ShuttlerManager {
    constructor(options = {}) {
        this.nodeId = options.nodeId || `node_${Math.random().toString(36).substr(2, 6)}`;
        this.storageDir = options.storageDir || path.join(process.cwd(), 'shuttler_storage');
        this.dbPath = path.join(this.storageDir, 'catalog.db');
        
        fs.ensureDirSync(this.storageDir);

        this.catalog = new Catalog(this.dbPath);
        this.discovery = new PeerDiscovery(options.discoveryPort || 41234, this.nodeId, options.transferPort || 5050);
        this.transfer = new FileTransfer(options.transferPort || 5050);
        this.hotspot = new HotspotManager();

        this.isRoot = false;
        this.rootNode = null;
        this.discoveryTimer = null;
        this.subnetCatalog = new Map(); // Global list: hash -> metadata
        this.syncInterval = null;
    }

    async init() {
        this.discovery.on('peerFound', (peer) => this.handlePeerFound(peer));
        this.discovery.on('peerLost', (peer) => this.handlePeerLost(peer));
        
        this.transfer.on('blockRequested', (data) => this.handleBlockRequest(data));
        this.transfer.on('catalogPushed', (data) => this.handleCatalogPush(data));
        this.transfer.on('catalogRequested', (data) => this.handleCatalogRequest(data));

        this.discovery.start();
        this.transfer.start();

        console.log(`[Manager] Node ${this.nodeId} initialized.`);
        this.checkRootStatus();

        // Start periodic sync
        this.syncInterval = setInterval(() => this.syncMetadata(), 5000);
    }

    checkRootStatus() {
        console.log('[Manager] Checking for existing Root node...');
        this.discoveryTimer = setTimeout(async () => {
            const peers = this.discovery.getActivePeers();
            const existingRoot = peers.find(p => p.isRoot);

            if (!existingRoot) {
                console.log('[Manager] No Root found. Attempting to become Root...');
                await this.promoteToRoot();
            } else {
                console.log(`[Manager] Root node already active: ${existingRoot.nodeId}`);
                this.rootNode = existingRoot;
            }
        }, 10000); // 10 second timeout for discovery
    }

    async promoteToRoot() {
        try {
            const supported = await this.hotspot.isSupported();
            if (supported) {
                const info = await this.hotspot.startHotspot(`SHUTTLE_${this.nodeId.toUpperCase()}`);
                this.isRoot = true;
                this.discovery.isRoot = true; // Tell discovery to broadcast Root status
                console.log(`[Manager] Node is now Root. SSID: ${info.ssid}, PASS: ${info.password}`);
            } else {
                console.warn('[Manager] Hotspot not supported. Proceeding as Software Root.');
                this.isRoot = true;
                this.discovery.isRoot = true; // Tell discovery to broadcast Root status
            }
        } catch (e) {
            console.error('[Manager] Failed to promote to Root:', e.message);
            if (process.platform === 'darwin') {
                console.info('[Manager] Manual Step Required (macOS):');
                console.info('1. Go to System Settings > Sharing > Internet Sharing.');
                console.info('2. Configure "Wi-Fi Options" with a name and password.');
                console.info('3. Toggle "Internet Sharing" ON.');
            } else if (process.platform === 'linux') {
                console.info('[Manager] Troubleshooting Linux Hotspot:');
                console.info('1. Ensure NetworkManager is installed and active.');
                console.info('2. Try running the application with sudo privileges.');
            }
        }
    }

    handlePeerFound(peer) {
        console.log(`[Manager] New peer discovered: ${peer.nodeId} at ${peer.address}:${peer.port} (Root: ${peer.isRoot})`);
        if (peer.isRoot && !this.isRoot) {
            this.rootNode = peer;
        }
    }

    handlePeerLost(peer) {
        console.log(`[Manager] Peer lost: ${peer.nodeId}`);
        // Anti-Churn: Remote files from this peer
        for (const [hash, meta] of this.subnetCatalog) {
            if (meta.sourceNode === peer.nodeId) {
                this.subnetCatalog.delete(hash);
            }
        }

        if (this.rootNode && this.rootNode.nodeId === peer.nodeId) {
            console.log('[Manager] Root node disappeared! Re-evaluating status...');
            this.rootNode = null;
            this.checkRootStatus();
        }
    }

    async handleBlockRequest({ socket, hash, chunkIndex }) {
        const file = await this.catalog.getFileByHash(hash);
        if (!file) return;

        const CHUNK_SIZE = 1024 * 1024;
        const start = chunkIndex * CHUNK_SIZE;
        const end = Math.min((chunkIndex + 1) * CHUNK_SIZE, file.size);

        if (start >= file.size) return;

        try {
            // Read specific block from file
            const fd = await fs.open(file.path, 'r');
            const buffer = Buffer.alloc(end - start);
            await fs.read(fd, buffer, 0, buffer.length, start);
            await fs.close(fd);

            await this.transfer.sendBlock(socket, hash, chunkIndex, buffer);
        } catch (e) {
            console.error('[Manager] Error reading file block:', e.message);
        }
    }

    async addFile(filePath) {
        return await this.catalog.addFile(filePath);
    }

    async listFiles() {
        return await this.catalog.getFiles();
    }

    /**
     * Swarm download: Request blocks from multiple peers.
     */
    async downloadFile(hash, targetPath) {
        let fileMetadata = await this.catalog.getFileByHash(hash);
        if (!fileMetadata) fileMetadata = this.subnetCatalog.get(hash);
        
        if (!fileMetadata) throw new Error('File metadata not found in local or subnet catalog.');

        const fileSize = fileMetadata.size;
        const CHUNK_SIZE = 1024 * 1024;
        const totalChunks = Math.ceil(fileSize / CHUNK_SIZE);
        
        const fd = await fs.open(targetPath, 'w');
        
        // Find peers that actually have this file
        const allPeers = this.discovery.getActivePeers();
        const providers = allPeers.filter(p => {
            // Either the peer is the designated source, or it's a Root node (which we assume has the catalog)
            // But to be precise, we check if this specific peer provided this file metadata
            return p.nodeId === fileMetadata.sourceNode || p.isRoot;
        });
        
        if (providers.length === 0) throw new Error('No active peers found that possess this file.');

        console.log(`[Manager] Starting swarm download for ${fileMetadata.name} from ${providers.length} peers`);

        for (let i = 0; i < totalChunks; i++) {
            const peer = providers[i % providers.length]; // Swarm across providers
            console.log(`[Manager] Fetching chunk ${i} from ${peer.nodeId}...`);
            try {
                const blockData = await this.transfer.requestBlock(peer.address, peer.port, hash, i);
                await fs.write(fd, blockData, 0, blockData.length, i * CHUNK_SIZE);
            } catch (e) {
                console.error(`[Manager] Failed to fetch chunk ${i} from ${peer.nodeId}:`, e.message);
                // Simple retry from another peer
                i--; // Retry the same chunk next iteration
            }
        }

        await fs.close(fd);
        console.log(`[Manager] Download complete: ${targetPath}`);
    }

    /**
     * Periodic metadata synchronization.
     */
    async syncMetadata() {
        const localFiles = await this.catalog.getFiles();
        
        if (this.isRoot) {
            // Root node: Already has the combined subnetCatalog from peers.
            // Just update local files in it.
            this.updateSubnetCatalog(this.nodeId, localFiles);
        } else if (this.rootNode) {
            // Peer node: Push local files to Root AND pull global catalog.
            try {
                await this.transfer.pushCatalog(this.rootNode.address, this.rootNode.port, this.nodeId, localFiles);
                const globalFiles = await this.transfer.fetchCatalog(this.rootNode.address, this.rootNode.port);
                this.mergeSubnetCatalog(globalFiles);
            } catch (e) {
                console.warn('[Manager] Catalog sync failed:', e.message);
            }
        }
    }

    handleCatalogPush({ nodeId, files }) {
        if (!this.isRoot) return;
        console.log(`[Manager] Received catalog push from ${nodeId} (${files.length} files)`);
        this.updateSubnetCatalog(nodeId, files);
    }

    handleCatalogRequest({ socket }) {
        const allFiles = Array.from(this.subnetCatalog.values());
        this.transfer.sendCatalog(socket, allFiles);
    }

    updateSubnetCatalog(nodeId, files) {
        files.forEach(f => {
            this.subnetCatalog.set(f.hash, { ...f, sourceNode: nodeId });
        });
    }

    mergeSubnetCatalog(files) {
        files.forEach(f => {
            if (f.sourceNode !== this.nodeId) {
                this.subnetCatalog.set(f.hash, f);
            }
        });
    }

    async getGlobalFiles() {
        const localFiles = await this.catalog.getFiles();
        const globalFiles = Array.from(this.subnetCatalog.values());
        
        // Combine and de-duplicate by hash
        const combined = new Map();
        globalFiles.forEach(f => combined.set(f.hash, f));
        localFiles.forEach(f => combined.set(f.hash, { ...f, sourceNode: 'local' }));
        
        return Array.from(combined.values());
    }
}

module.exports = ShuttlerManager;
