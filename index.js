const express = require('express');
const path = require('path');
const ShuttlerManager = require('./src/app/manager');
const multer = require('multer');
const fs = require('fs-extra');
const chokidar = require('chokidar');

const app = express();
const port = process.env.PORT || 3333;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'src', 'ui')));

const manager = new ShuttlerManager({
    storageDir: process.env.STORAGE_DIR || path.join(process.cwd(), 'shuttler_storage'),
    transferPort: process.env.TRANSFER_PORT || 5555,
    discoveryPort: process.env.DISCOVERY_PORT || 41234
});

const sharedDir = path.join(process.cwd(), 'shared_files');
fs.ensureDirSync(sharedDir);

// Multer configuration for file uploads
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, sharedDir);
    },
    filename: (req, file, cb) => {
        cb(null, file.originalname);
    }
});
const upload = multer({ storage });

// API Endpoints
app.get('/api/peers', (req, res) => {
    res.json(manager.discovery.getActivePeers());
});

app.get('/api/files', async (req, res) => {
    const files = await manager.getGlobalFiles();
    res.json(files);
});

app.get('/api/status', (req, res) => {
    res.json({
        nodeId: manager.nodeId,
        isRoot: manager.isRoot,
        rootNode: manager.rootNode
    });
});

app.post('/api/download', async (req, res) => {
    const { hash, fileName } = req.body;
    const targetPath = path.join(manager.storageDir, 'downloads', fileName);
    
    try {
        require('fs-extra').ensureDirSync(path.join(manager.storageDir, 'downloads'));
        await manager.downloadFile(hash, targetPath);
        res.json({ message: 'Download started/completed successfully.', path: targetPath });
    } catch (e) {
        res.status(500).json({ message: 'Download failed: ' + e.message });
    }
});

app.post('/api/upload', upload.array('files'), (req, res) => {
    try {
        const fileNames = req.files.map(f => f.originalname);
        res.json({ message: `Successfully uploaded ${fileNames.length} file(s).`, files: fileNames });
    } catch (e) {
        res.status(500).json({ message: 'Upload failed: ' + e.message });
    }
});

// Real-time file system monitoring
async function start() {
    await manager.init();
    
    // Watch for new or changed files
    const watcher = chokidar.watch(sharedDir, {
        persistent: true,
        ignoreInitial: false,
        awaitWriteFinish: true
    });

    watcher.on('add', async (filePath) => {
        console.log(`[Watcher] New file detected: ${path.basename(filePath)}`);
        await manager.addFile(filePath);
    });

    watcher.on('change', async (filePath) => {
        console.log(`[Watcher] File changed: ${path.basename(filePath)}`);
        await manager.addFile(filePath);
    });

    app.listen(port, () => {
        console.log(`[UI] Dashboard available at http://localhost:${port}`);
    });
}

start().catch(console.error);
