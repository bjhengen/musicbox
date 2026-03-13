module.exports = {
  apps: [{
    name: 'musicbox',
    script: 'server.js',
    cwd: '/Users/BHENGEN/dev/musicbox',
    watch: false,
    autorestart: true,
    max_restarts: 10,
    restart_delay: 2000,
    env: {
      NODE_ENV: 'production',
    },
    log_file: '/Users/BHENGEN/dev/musicbox/musicbox.log',
    time: true,
  }],
};
