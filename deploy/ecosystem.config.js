// PM2 keeps the app running and restarts it after crashes or reboots.
//   pm2 start deploy/ecosystem.config.js && pm2 save && pm2 startup
module.exports = {
  apps: [{ name: 'smartride', script: 'server.js', cwd: __dirname + '/..', instances: 1, autorestart: true, max_memory_restart: '400M' }],
};
