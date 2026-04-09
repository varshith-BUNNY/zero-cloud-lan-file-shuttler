const { exec } = require('child_process');
const util = require('util');
const crypto = require('crypto');
const execPromise = util.promisify(exec);

class HotspotManager {
    constructor(secretSalt = 'zero-cloud-shuttler-v1') {
        this.secretSalt = secretSalt;
        this.platform = process.platform;
    }

    /**
     * Derives a passphrase from an SSID using SHA-256.
     * @param {string} ssid 
     * @returns {string}
     */
    derivePassphrase(ssid) {
        return crypto.createHash('sha256')
            .update(ssid + this.secretSalt)
            .digest('hex')
            .substring(0, 12); // Use first 12 chars
    }

    /**
     * Creates and starts a hosted network.
     */
    async startHotspot(ssid = 'SHUTTLE_NODE') {
        const password = this.derivePassphrase(ssid);
        
        switch (this.platform) {
            case 'win32':
                return this.startWindowsHotspot(ssid, password);
            case 'linux':
                return this.startLinuxHotspot(ssid, password);
            case 'darwin':
                throw new Error('macOS does not support programmatic hotspot creation. Please enable "Internet Sharing" in System Settings > Sharing > Wi-Fi Options.');
            default:
                throw new Error(`Platform ${this.platform} is not supported for automatic hotspot creation.`);
        }
    }

    async startWindowsHotspot(ssid, password) {
        console.log(`[Hotspot] Windows: Setting up SSID: ${ssid}, PASS: ${password}`);
        try {
            await execPromise(`netsh wlan set hostednetwork mode=allow ssid="${ssid}" key="${password}"`);
            await execPromise(`netsh wlan start hostednetwork`);
            return { ssid, password, success: true };
        } catch (error) {
            if (error.message.includes('not be started')) {
                throw new Error('Hosted network support is missing or disabled in your Wi-Fi driver.');
            }
            throw error;
        }
    }

    async startLinuxHotspot(ssid, password) {
        console.log(`[Hotspot] Linux: Setting up SSID: ${ssid}, PASS: ${password}`);
        try {
            // Using nmcli (NetworkManager)
            // ifname is usually wlan0 but can vary. We'll attempt to find it or let nmcli handle it.
            await execPromise(`nmcli device wifi hotspot ssid "${ssid}" password "${password}"`);
            return { ssid, password, success: true };
        } catch (error) {
            if (error.message.includes('not found')) {
                throw new Error('NetworkManager (nmcli) is not installed or running. Required for Linux hotspots.');
            }
            throw new Error(`Failed to start Linux hotspot: ${error.message}. (Did you run with sudo?)`);
        }
    }

    async stopHotspot() {
        try {
            if (this.platform === 'win32') {
                await execPromise(`netsh wlan stop hostednetwork`);
            } else if (this.platform === 'linux') {
                // To stop a hotspot in nmcli, we usually just disconnect or bring the device down
                // But a simple clear way is to down the hotspot connection
                await execPromise(`nmcli connection down Hotspot`);
            }
        } catch (error) {
            console.warn('[Hotspot] Failed to stop hotspot:', error.message);
        }
    }

    /**
     * Checks if hosted network is supported.
     */
    async isSupported() {
        try {
            if (this.platform === 'win32') {
                const { stdout } = await execPromise('netsh wlan show drivers');
                return stdout.includes('Hosted network supported  : Yes');
            } else if (this.platform === 'linux') {
                const { stdout } = await execPromise('nmcli --version');
                return stdout.includes('nmcli tool');
            } else if (this.platform === 'darwin') {
                return false; // Terminal creation not supported on macOS
            }
            return false;
        } catch (e) {
            return false;
        }
    }
}

module.exports = HotspotManager;
