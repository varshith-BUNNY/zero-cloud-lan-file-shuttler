const net = require('net');
const fs = require('fs-extra');
const { EventEmitter } = require('events');

class FileTransfer extends EventEmitter {
    constructor(port = 5000) {
        super();
        this.port = port;
        this.server = net.createServer((socket) => this.handleConnection(socket));
        this.connections = new Set();
        this.chunkSize = 1024 * 1024; // 1MB chunks
    }

    start() {
        this.server.listen(this.port, () => {
            console.log(`Transfer server listening on port ${this.port}`);
        });
    }

    handleConnection(socket) {
        this.connections.add(socket);
        let buffer = Buffer.alloc(0);

        socket.on('data', async (chunk) => {
            buffer = Buffer.concat([buffer, chunk]);
            
            // Basic packet structure: [HEADER_LENGTH (4 bytes)][JSON_HEADER][DATA...]
            if (buffer.length < 4) return;
            const headerLength = buffer.readInt32BE(0);
            
            if (buffer.length < 4 + headerLength) return;
            const header = JSON.parse(buffer.toString('utf8', 4, 4 + headerLength));
            const data = buffer.slice(4 + headerLength);

            await this.processMessage(socket, header, data);
            
            // Clear processed header (simplified, might need better framing)
            buffer = Buffer.alloc(0);
        });

        socket.on('close', () => this.connections.delete(socket));
        socket.on('error', (err) => console.error('Connection error:', err));
    }

    async processMessage(socket, header, data) {
        switch (header.type) {
            case 'GET_BLOCK':
                const { hash, chunkIndex } = header;
                this.emit('blockRequested', { socket, hash, chunkIndex });
                break;
            case 'BLOCK_DATA':
                this.emit('blockReceived', { hash: header.hash, chunkIndex: header.chunkIndex, data });
                break;
            case 'PUSH_CATALOG':
                this.emit('catalogPushed', { nodeId: header.nodeId, files: header.files });
                break;
            case 'GET_CATALOG':
                this.emit('catalogRequested', { socket });
                break;
            case 'CATALOG_DATA':
                this.emit('catalogReceived', { files: header.files });
                break;
        }
    }

    /**
     * Sends a catalog to a specific socket.
     */
    async sendCatalog(socket, files) {
        const header = JSON.stringify({
            type: 'CATALOG_DATA',
            files
        });
        const headerBuf = Buffer.from(header);
        const packet = Buffer.alloc(4 + headerBuf.length);
        packet.writeInt32BE(headerBuf.length, 0);
        headerBuf.copy(packet, 4);
        socket.write(packet);
    }

    /**
     * Pushes local catalog to a peer.
     */
    async pushCatalog(address, port, nodeId, files) {
        return new Promise((resolve, reject) => {
            const client = new net.Socket();
            client.connect(port, address, () => {
                const header = JSON.stringify({
                    type: 'PUSH_CATALOG',
                    nodeId,
                    files
                });
                const headerBuf = Buffer.from(header);
                const packet = Buffer.alloc(4 + headerBuf.length);
                packet.writeInt32BE(headerBuf.length, 0);
                headerBuf.copy(packet, 4);
                client.write(packet, () => {
                    client.destroy();
                    resolve();
                });
            });
            client.on('error', reject);
        });
    }

    /**
     * Requests global catalog from a peer (usually Root).
     */
    async fetchCatalog(address, port) {
        return new Promise((resolve, reject) => {
            const client = new net.Socket();
            client.connect(port, address, () => {
                const header = JSON.stringify({ type: 'GET_CATALOG' });
                const headerBuf = Buffer.from(header);
                const packet = Buffer.alloc(4 + headerBuf.length);
                packet.writeInt32BE(headerBuf.length, 0);
                headerBuf.copy(packet, 4);
                client.write(packet);
            });

            let buffer = Buffer.alloc(0);
            client.on('data', (chunk) => {
                buffer = Buffer.concat([buffer, chunk]);
                if (buffer.length >= 4) {
                    const hLen = buffer.readInt32BE(0);
                    if (buffer.length >= 4 + hLen) {
                        const header = JSON.parse(buffer.toString('utf8', 4, 4 + hLen));
                        if (header.type === 'CATALOG_DATA') {
                            client.destroy();
                            resolve(header.files);
                        }
                    }
                }
            });

            client.on('error', reject);
        });
    }

    /**
     * Sends a block of a file to a specific socket.
     */
    async sendBlock(socket, hash, chunkIndex, blockData) {
        const header = JSON.stringify({
            type: 'BLOCK_DATA',
            hash,
            chunkIndex,
            size: blockData.length
        });
        
        const headerBuf = Buffer.from(header);
        const packet = Buffer.alloc(4 + headerBuf.length + blockData.length);
        packet.writeInt32BE(headerBuf.length, 0);
        headerBuf.copy(packet, 4);
        blockData.copy(packet, 4 + headerBuf.length);
        
        socket.write(packet);
    }

    /**
     * Requests a block from a specific peer.
     */
    async requestBlock(address, port, hash, chunkIndex) {
        return new Promise((resolve, reject) => {
            const client = new net.Socket();
            client.connect(port, address, () => {
                const header = JSON.stringify({
                    type: 'GET_BLOCK',
                    hash,
                    chunkIndex
                });
                const headerBuf = Buffer.from(header);
                const packet = Buffer.alloc(4 + headerBuf.length);
                packet.writeInt32BE(headerBuf.length, 0);
                headerBuf.copy(packet, 4);
                client.write(packet);
            });

            let buffer = Buffer.alloc(0);
            client.on('data', (chunk) => {
                buffer = Buffer.concat([buffer, chunk]);
                if (buffer.length >= 4) {
                    const hLen = buffer.readInt32BE(0);
                    if (buffer.length >= 4 + hLen) {
                        const header = JSON.parse(buffer.toString('utf8', 4, 4 + hLen));
                        if (header.type === 'BLOCK_DATA') {
                            const data = buffer.slice(4 + hLen);
                            client.destroy();
                            resolve(data);
                        }
                    }
                }
            });

            client.on('error', reject);
            client.setTimeout(5000, () => {
                client.destroy();
                reject(new Error('Timeout'));
            });
        });
    }

    stop() {
        this.server.close();
        for (const socket of this.connections) {
            socket.destroy();
        }
    }
}

module.exports = FileTransfer;
