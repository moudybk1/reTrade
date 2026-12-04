// PM2 process configuration for single-VPS deployment (Indexer :4000 + Next.js Web :3000).
// Usage: pm2 startOrReload deploy/ecosystem.config.cjs && pm2 save
const path = require('node:path');
const root = path.resolve(__dirname, '..');

module.exports = {
  apps: [
    {
      name: 'retrade-indexer',
      cwd: root,
      script: 'deploy/start-indexer.sh',
      interpreter: '/bin/bash',
      instances: 1,
      autorestart: true,
      max_memory_restart: '512M',
      env: {
        NODE_ENV: 'production',
        PORT: '4000',
      },
    },
    {
      name: 'retrade-web',
      cwd: path.join(root, 'web'),
      script: 'node_modules/.bin/next',
      args: 'start -H 127.0.0.1 -p 3000',
      instances: 1,
      autorestart: true,
      max_memory_restart: '768M',
      env: {
        NODE_ENV: 'production',
        PORT: '3000',
      },
    },
  ],
};
