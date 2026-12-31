// Отдельный процесс сервиса учёта. Запускать: env -u max_memory_restart pm2 start ecosystem.config.cjs
module.exports = {
  apps: [{
    name: "trientes-books",
    cwd: __dirname,
    script: "node_modules/.bin/tsx",
    args: "src/main.ts",
    max_memory_restart: "256M",
    env: { NODE_ENV: "production" },
  }],
};
