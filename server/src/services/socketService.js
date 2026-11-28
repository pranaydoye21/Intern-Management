import { Server } from 'socket.io';
import { env } from '../config/env.js';
import { AUTH_COOKIE_NAME, verifyToken } from '../middleware/auth.js';
import { logger } from '../utils/logger.js';

function parseCookieHeader(cookieHeader = '') {
  const out = {};
  for (const part of String(cookieHeader).split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

export function setupSocketServer(httpServer, dataService) {
  const allowedOrigins = env.clientUrl
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const io = new Server(httpServer, {
    maxHttpBufferSize: 1e6,
    pingTimeout: 60000,
    pingInterval: 25000,
    connectionStateRecovery: {
      maxDisconnectionDuration: 2 * 60 * 1000,
    },
    cors: {
      origin: (origin, cb) => {
        if (!origin || allowedOrigins.includes(origin) || env.nodeEnv !== 'production') {
          return cb(null, true);
        }
        return cb(new Error('Not allowed by CORS'));
      },
      credentials: true,
    },
  });

  io.use(async (socket, next) => {
    try {
      const cookies = parseCookieHeader(socket.handshake.headers?.cookie);
      const token = socket.handshake.auth?.token || cookies[AUTH_COOKIE_NAME] || null;
      if (!token) {
        return next(new Error('Authentication required'));
      }
      const decoded = verifyToken(token);
      if (decoded.role === 'manager') {
        socket.user = { role: 'manager', email: decoded.email };
        return next();
      }
      if (decoded.role === 'student') {
        const student = await dataService.getStudentByKey(decoded.key);
        if (!student) return next(new Error('Invalid account'));
        socket.user = {
          role: 'student',
          key: student.key,
          trackCode: student.trackCode,
        };
        return next();
      }
      return next(new Error('Invalid role'));
    } catch {
      return next(new Error('Invalid token'));
    }
  });

  io.on('connection', (socket) => {
    if (socket.user?.role === 'manager') {
      socket.join('role:manager');
    } else if (socket.user?.role === 'student') {
      socket.join('role:student');
      socket.join('all');
      socket.join(`student:${socket.user.key}`);
      socket.join(`track:${socket.user.trackCode}`);
      if (socket.user.trackCode === 'PY') {
        socket.join('py');
      } else if (socket.user.trackCode === 'MERN') {
        socket.join('mern');
      }
    }
    logger.debug('Socket connected', { id: socket.id, role: socket.user?.role });
  });

  return {
    io,
    emitTaskEvent(eventName, task) {
      io.to('role:manager').emit(eventName, { task });
      if (task.assignedStudentKey) {
        io.to(`student:${task.assignedStudentKey}`).emit(eventName, { task });
      } else if (task.targetTrackCode === 'BOTH' || task.targetTrackCode === 'B') {
        io.to('all').emit(eventName, { task });
      } else if (task.targetTrackCode === 'PY') {
        io.to('py').emit(eventName, { task });
      } else if (task.targetTrackCode === 'MERN') {
        io.to('mern').emit(eventName, { task });
      } else {
        io.to(`track:${task.targetTrackCode}`).emit(eventName, { task });
      }
    },
    emitToStudent(studentKey, eventName, payload) {
      io.to(`student:${studentKey}`).emit(eventName, payload);
    },
    emitToManagers(eventName, payload) {
      io.to('role:manager').emit(eventName, payload);
    },
  };
}
