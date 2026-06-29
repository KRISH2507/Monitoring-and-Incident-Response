'use strict';

const { createLogger, format, transports } = require('winston');

const logger = createLogger({
  level: process.env.LOG_LEVEL || 'info',
  format: format.combine(
    format.timestamp({ format: 'YYYY-MM-DDTHH:mm:ss.SSSZ' }),
    format.errors({ stack: true }),
    format.json()
  ),
  defaultMeta: {
    service: 'orders-service',
    version: process.env.npm_package_version || '1.0.0',
  },
  transports: [
    new transports.Console(),
  ],
});

module.exports = logger;
