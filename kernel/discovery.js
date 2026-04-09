const dgram = require('dgram');
const { EventEmitter } = require('events');

class PeerDiscovery extends EventEmitter {
    constructor(discoveryPort = 41234, nodeId, tcpPort = 5050) {
        super();
        this.port = discoveryPort;
        this.tcpPort = tcpPort;
        this.nodeId = nodeId || `node_${Math.random().toString(36).substr(2, 9)}`;
        this.socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
        this.peers = new Map();
        this.broadcastInterval = null;
        this.isRoot = false;
    }

    start() {
        this.socket.on('message', (msg, rinfo) => {
            try {
                const data = JSON.parse(msg.toString());
                if (data.nodeId === this.nodeId) return;

                const peer = {
                    nodeId: data.nodeId,
                    address: rinfo.address,
                    port: data.port,
                    isRoot: data.isRoot,
                    lastSeen: Date.now()
                };

                if (!this.peers.has(peer.nodeId)) {
                    this.emit('peerFound', peer);
                }
                this.peers.set(peer.nodeId, peer);
            } catch (e) {
                // Ignore invalid packets
            }
        });

        this.socket.on('listening', () => {
            this.socket.setBroadcast(true);
            const address = this.socket.address();
            console.log(`Discovery listening on ${address.address}:${address.port}`);
        });

        this.socket.bind(this.port);

        // Start broadcasting presence using instance state
        this.broadcastInterval = setInterval(() => {
            this.broadcastPresence(this.isRoot, this.tcpPort);
        }, 3000);
    }

    broadcastPresence(isRoot = false, tcpPort = 5050) {
        const message = JSON.stringify({
            nodeId: this.nodeId,
            port: tcpPort,
            isRoot: isRoot
        });

        this.socket.send(message, 0, message.length, this.port, '255.255.255.255');
    }

    stop() {
        if (this.broadcastInterval) clearInterval(this.broadcastInterval);
        this.socket.close();
    }

    getActivePeers() {
        const now = Date.now();
        const activePeers = [];
        for (const [id, peer] of this.peers) {
            if (now - peer.lastSeen < 10000) { // 10 second timeout
                activePeers.push(peer);
            } else {
                this.peers.delete(id);
                this.emit('peerLost', peer);
            }
        }
        return activePeers;
    }
}

module.exports = PeerDiscovery;
