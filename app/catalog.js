const crypto = require('crypto');
const fs = require('fs-extra');
const path = require('path');
const Datastore = require('nedb-promises');

class Catalog {
    constructor(dbPath) {
        this.db = Datastore.create({ filename: dbPath, autoload: true });
    }

    /**
     * Generates a SHA-256 hash for a file.
     * @param {string} filePath 
     * @returns {Promise<string>}
     */
    async hashFile(filePath) {
        return new Promise((resolve, reject) => {
            const hash = crypto.createHash('sha256');
            const stream = fs.createReadStream(filePath);
            stream.on('error', err => reject(err));
            stream.on('data', chunk => hash.update(chunk));
            stream.on('end', () => resolve(hash.digest('hex')));
        });
    }

    /**
     * Adds a file to the local catalog.
     * @param {string} filePath 
     * @param {Object} metadata 
     */
    async addFile(filePath, metadata = {}) {
        const stats = await fs.stat(filePath);
        const hash = await this.hashFile(filePath);
        const fileName = path.basename(filePath);

        const fileEntry = {
            hash,
            name: fileName,
            size: stats.size,
            path: filePath,
            addedAt: new Date(),
            ...metadata
        };

        return await this.db.update({ hash }, fileEntry, { upsert: true });
    }

    async getFiles() {
        return await this.db.find({});
    }

    async getFileByHash(hash) {
        return await this.db.findOne({ hash });
    }
}

module.exports = Catalog;
