# Zero-Cloud Shuttler 🚀

A decentralized P2P file-sharing protocol for local networks (LAN) that functions without an internet connection.

## Features
- **Auto-Discovery**: Nodes find each other automatically on the local network via UDP.
- **Root Selection**: Elects a primary node to coordinate the subnet.
- **Drag-and-Drop Sharing**: Share files by dragging them into the dashboard.
- **Global Catalog**: See and download files shared by anyone in the network.
- **Hotspot Support**: Can automatically create a Wi-Fi hotspot on Windows.

## Installation

1. Ensure you have [Node.js](https://nodejs.org/) installed.
2. Clone this repository (if applicable) or navigate to the project folder.
3. Install dependencies:
   ```bash
   npm install
   ```

## Getting Started

To start the application, run:
```bash
npm start
```

Once started:
1. Open your browser and go to: `http://localhost:3333`
2. Place files in the `shared_files` folder OR drag files into the dashboard to share them.
3. Other users on the same Wi-Fi running the same app will see your files and can download them.

## Configuration
You can change the ports and storage directory using environment variables:
- `PORT`: Dashboard port (default: 3333)
- `TRANSFER_PORT`: TCP transfer port (default: 5555)
- `DISCOVERY_PORT`: UDP discovery port (default: 41234)
- `STORAGE_DIR`: Where downloads are saved.

## Environment Requirements
- **OS**: Windows (for full hotspot functionality). 
- **Network**: All devices must be on the same Local Area Network (Wi-Fi/Ethernet).

## Testing Multiple Nodes on One Machine
If you want to simulate two nodes on the same computer, you must give them unique ports:
```bash
# Node 1 (Default)
npm start

# Node 2 (Custom Ports)
# PowerShell:
$env:PORT=4444; $env:TRANSFER_PORT=6666; node index.js
# CMD:
set PORT=4444 && set TRANSFER_PORT=6666 && node index.js
```
