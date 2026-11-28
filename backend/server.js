require('dotenv').config();

const fs = require('fs');
const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');

const { db, initializeDb } = require('./database/db');
const reminderService = require('./services/reminderService');

const authRoutes = require('./routes/auth');
const patientRoutes = require('./routes/patients');
const recoveryRoutes = require('./routes/recovery');
const medicationRoutes = require('./routes/medications');
const callRoutes = require('./routes/calls');
const emergencyRoutes = require('./routes/emergency');
const caregiverRoutes = require('./routes/caregiver');

const app = express();
const PORT = process.env.PORT || 3000;

// Initialize database schema
initializeDb();

// Ensure uploads directory exists
const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

// Configure Multer for file uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadsDir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    cb(null, `${Date.now()}-${uuidv4()}${ext}`);
  },
});

const fileFilter = (req, file, cb) => {
  const allowedMimes = [
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'application/pdf',
    'text/plain',
  ];
  if (allowedMimes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    const err = new Error('Unsupported file type. Allowed types: JPEG, PNG, WEBP, GIF, PDF, TXT.');
    err.status = 400;
    cb(err, false);
  }
};

const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 10 * 1024 * 1024, // 10 MB limit
  },
});

// Expose upload middleware and paths on app.locals for routes if needed
app.locals.upload = upload;
app.locals.uploadsDir = uploadsDir;

// Security and parsing middleware
app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors());
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true, limit: '5mb' }));

// Static assets (segregated frontend directory)
const frontendDir = path.join(__dirname, '../frontend');
app.use(express.static(frontendDir));
app.use('/uploads', express.static(uploadsDir));

// Rate limiting
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 500,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === 'test',
  message: {
    error: 'Too many requests from this IP, please try again after 15 minutes.',
  },
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => process.env.NODE_ENV === 'test' || req.method === 'GET',
  message: {
    error: 'Too many authentication attempts, please try again after 15 minutes.',
  },
});

app.use('/api/auth', authLimiter);
app.use('/api', apiLimiter);

// Health check endpoint
app.get('/api/health', (req, res) => {
  try {
    const row = db.prepare('SELECT 1 AS ok').get();
    res.json({
      status: 'healthy',
      service: 'MediVox',
      database: row && row.ok === 1 ? 'connected' : 'degraded',
      supabaseConnected: Boolean(
        process.env.SUPABASE_URL &&
        process.env.SUPABASE_ANON_KEY &&
        String(process.env.SUPABASE_URL).startsWith('http')
      ),
      inAppCallMode: process.env.IN_APP_CALL_MODE !== 'false',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
    });
  } catch (err) {
    res.status(503).json({
      status: 'error',
      service: 'MediVox',
      database: 'disconnected',
      error: err.message,
      timestamp: new Date().toISOString(),
    });
  }
});

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/patients', patientRoutes);
app.use('/api/recovery', recoveryRoutes);
app.use('/api/medications', medicationRoutes);
app.use('/api/calls', callRoutes);
app.use('/api/emergency', emergencyRoutes);
app.use('/api/caregiver', caregiverRoutes);

// Fallback for unknown API routes
app.use('/api', (req, res) => {
  res.status(404).json({ error: `API endpoint not found: ${req.method} ${req.originalUrl}` });
});

// Serve index.html for frontend routes if present
app.get('*', (req, res, next) => {
  const indexPath = path.join(frontendDir, 'index.html');
  if (fs.existsSync(indexPath)) {
    return res.sendFile(indexPath);
  }
  return next();
});

// Error handling middleware
app.use((err, req, res, next) => {
  if (res.headersSent) {
    return next(err);
  }

  if (err instanceof multer.MulterError) {
    const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    return res.status(status).json({
      error: err.message || 'File upload error',
      code: err.code,
    });
  }

  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON payload' });
  }

  const statusCode = err.status || err.statusCode || 500;
  if (statusCode >= 500) {
    console.error('Unhandled server error:', err);
  }

  return res.status(statusCode).json({
    error: err.message || 'Internal server error',
    ...(process.env.NODE_ENV === 'development' && statusCode >= 500 ? { stack: err.stack } : {}),
  });
});

// Start server and background reminder scheduler when executed directly
if (require.main === module) {
  const os = require('os');
  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`MediVox server running on port ${PORT} (${process.env.NODE_ENV || 'development'})`);
    const ifaces = os.networkInterfaces();
    for (const addrs of Object.values(ifaces)) {
      for (const addr of addrs || []) {
        if (addr.family === 'IPv4' && !addr.internal) {
          console.log(`  Phone/LAN URL: http://${addr.address}:${PORT}/login.html`);
        }
      }
    }
    if (reminderService && typeof reminderService.startReminderScheduler === 'function') {
      reminderService.startReminderScheduler();
    }
  });

  const shutdown = (signal) => {
    console.log(`Received ${signal}. Shutting down MediVox server...`);
    if (reminderService && typeof reminderService.stopReminderScheduler === 'function') {
      reminderService.stopReminderScheduler();
    }
    server.close(() => {
      try {
        db.close();
      } catch (closeErr) {
        console.error('Error closing database:', closeErr);
      }
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

module.exports = app;
