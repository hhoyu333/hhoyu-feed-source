// Quick Electron launcher that logs main process output
const { app } = require('electron');
const { spawn } = require('child_process');

// Pipe all console output
const originalLog = console.log;
const originalError = console.error;
console.log = (...args) => { process.stdout.write('[LOG] ' + args.join(' ') + '\n'); originalLog.apply(console, args); };
console.error = (...args) => { process.stderr.write('[ERR] ' + args.join(' ') + '\n'); originalError.apply(console, args); };

// Load the main app
require('./dist/main.js');
