module.exports = {
  apps: [
    {
      name: 'rgb-led-daemon',
      script: './server.js',
      cwd: __dirname,
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      max_memory_restart: '256M',
      node_args: '--max-old-space-size=192',
      env: { PORT: 8765 },
    },
  ],
};
