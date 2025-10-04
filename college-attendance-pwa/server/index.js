const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const compression = require('compression');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { Pool } = require('pg');
const QRCode = require('qrcode');
const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');
require('dotenv').config();

const app = express();
const port = process.env.PORT || 5000;

// Database connection
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
});

// Middleware
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com"],
      imgSrc: ["'self'", "data:", "https:"],
      scriptSrc: ["'self'"],
      connectSrc: ["'self'", "https://api.college-attendance.com"],
    },
  },
}));

app.use(cors({
  origin: process.env.FRONTEND_URL || 'http://localhost:3000',
  credentials: true
}));

app.use(compression());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // limit each IP to 100 requests per windowMs
  message: 'Too many requests from this IP'
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5, // limit auth requests
  message: 'Too many authentication attempts'
});

app.use(limiter);
app.use('/api/auth', authLimiter);

// JWT middleware
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: 'Access token required' });
  }

  jwt.verify(token, process.env.JWT_SECRET, (err, user) => {
    if (err) {
      return res.status(403).json({ error: 'Invalid token' });
    }
    req.user = user;
    next();
  });
};

// Role-based middleware
const requireRole = (roles) => (req, res, next) => {
  if (!roles.includes(req.user.role)) {
    return res.status(403).json({ error: 'Insufficient permissions' });
  }
  next();
};

// Utility functions
const hashPassword = async (password) => {
  return await bcrypt.hash(password, 12);
};

const comparePassword = async (password, hash) => {
  return await bcrypt.compare(password, hash);
};

const generateJWT = (user) => {
  return jwt.sign(
    { 
      id: user.id, 
      role: user.role, 
      email: user.email,
      deviceId: user.device_id 
    },
    process.env.JWT_SECRET,
    { expiresIn: '24h' }
  );
};

const generateQRToken = () => {
  return crypto.randomBytes(32).toString('hex');
};

const calculateDistance = (lat1, lon1, lat2, lon2) => {
  const R = 6371e3; // Earth's radius in meters
  const φ1 = (lat1 * Math.PI) / 180;
  const φ2 = (lat2 * Math.PI) / 180;
  const Δφ = ((lat2 - lat1) * Math.PI) / 180;
  const Δλ = ((lon2 - lon1) * Math.PI) / 180;

  const a =
    Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
    Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return R * c;
};

// Routes

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'OK', timestamp: new Date().toISOString() });
});

// Authentication routes
app.post('/api/auth/login', async (req, res) => {
  try {
    const { identifier, password, role, deviceId } = req.body;
    
    if (!identifier || !password || !role) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    let user = null;
    let table = '';
    let idField = '';

    switch (role) {
      case 'student':
        table = 'students';
        idField = 'student_id';
        break;
      case 'teacher':
        table = 'teachers';
        idField = 'employee_id';
        break;
      case 'admin':
        table = 'admins';
        idField = 'username';
        break;
      default:
        return res.status(400).json({ error: 'Invalid role' });
    }

    const result = await pool.query(
      `SELECT * FROM ${table} WHERE ${idField} = $1 AND is_active = true`,
      [identifier]
    );

    user = result.rows[0];

    if (!user || !await comparePassword(password, user.password_hash)) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    // Device binding check
    if (process.env.ENABLE_DEVICE_BINDING === 'true') {
      if (user.device_id && user.device_id !== deviceId) {
        return res.status(403).json({ 
          error: 'Device not authorized. Contact administrator to reset device binding.' 
        });
      }

      // Update device ID if not set
      if (!user.device_id && deviceId) {
        await pool.query(
          `UPDATE ${table} SET device_id = $1, last_login = NOW() WHERE id = $2`,
          [deviceId, user.id]
        );
      }
    }

    // Update last login
    await pool.query(
      `UPDATE ${table} SET last_login = NOW() WHERE id = $1`,
      [user.id]
    );

    const token = generateJWT({ ...user, role });

    // Remove sensitive information
    delete user.password_hash;
    delete user.face_encoding;

    res.json({
      token,
      user: { ...user, role },
      expiresIn: '24h'
    });

  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Student routes
app.get('/api/student/profile', authenticateToken, requireRole(['student']), async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT s.*, sec.name as section_name, sec.code as section_code,
             b.name as branch_name
      FROM students s
      JOIN sections sec ON s.section_id = sec.id
      JOIN branches b ON sec.branch_id = b.id
      WHERE s.id = $1
    `, [req.user.id]);

    if (!result.rows[0]) {
      return res.status(404).json({ error: 'Student not found' });
    }

    const student = result.rows[0];
    delete student.password_hash;
    delete student.face_encoding;

    res.json(student);
  } catch (error) {
    console.error('Profile error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/student/attendance/history', authenticateToken, requireRole(['student']), async (req, res) => {
  try {
    const { page = 1, limit = 20 } = req.query;
    const offset = (page - 1) * limit;

    const result = await pool.query(`
      SELECT a.*, s.session_date, s.start_time, s.end_time,
             sub.name as subject_name, sub.code as subject_code,
             t.name as teacher_name
      FROM attendance a
      JOIN sessions s ON a.session_id = s.id
      JOIN subjects sub ON s.subject_id = sub.id
      JOIN teachers t ON s.teacher_id = t.id
      WHERE a.student_id = $1
      ORDER BY s.session_date DESC, s.start_time DESC
      LIMIT $2 OFFSET $3
    `, [req.user.id, limit, offset]);

    const countResult = await pool.query(
      'SELECT COUNT(*) FROM attendance WHERE student_id = $1',
      [req.user.id]
    );

    res.json({
      attendance: result.rows,
      total: parseInt(countResult.rows[0].count),
      page: parseInt(page),
      totalPages: Math.ceil(countResult.rows[0].count / limit)
    });
  } catch (error) {
    console.error('Attendance history error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/student/attendance/mark', authenticateToken, requireRole(['student']), async (req, res) => {
  const client = await pool.connect();
  
  try {
    await client.query('BEGIN');

    const {
      sessionId,
      token,
      latitude,
      longitude,
      faceVerified,
      deviceInfo,
      verificationFlags
    } = req.body;

    // Validate session and token
    const sessionResult = await client.query(`
      SELECT s.*, b.latitude as branch_lat, b.longitude as branch_lng, 
             b.geofence_radius, sub.name as subject_name
      FROM sessions s
      JOIN subjects sub ON s.subject_id = sub.id
      JOIN sections sec ON sub.section_id = sec.id
      JOIN branches b ON sec.branch_id = b.id
      WHERE s.id = $1 AND s.qr_token = $2 AND s.is_active = true
    `, [sessionId, token]);

    if (!sessionResult.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Invalid session or token' });
    }

    const session = sessionResult.rows[0];

    // Check token expiry
    if (new Date(session.qr_expires_at) < new Date()) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'QR code expired' });
    }

    // Check if student belongs to the session's section
    const studentResult = await client.query(
      'SELECT section_id FROM students WHERE id = $1',
      [req.user.id]
    );

    const subjectResult = await client.query(
      'SELECT section_id FROM subjects WHERE id = $1',
      [session.subject_id]
    );

    if (studentResult.rows[0].section_id !== subjectResult.rows[0].section_id) {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: 'Not enrolled in this session' });
    }

    // Check if already marked
    const existingResult = await client.query(
      'SELECT id FROM attendance WHERE student_id = $1 AND session_id = $2',
      [req.user.id, sessionId]
    );

    if (existingResult.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Attendance already marked for this session' });
    }

    // Verify location
    let locationVerified = false;
    let distanceFromClass = null;

    if (latitude && longitude) {
      distanceFromClass = calculateDistance(
        latitude,
        longitude,
        session.branch_lat,
        session.branch_lng
      );
      locationVerified = distanceFromClass <= session.geofence_radius;
    }

    // Determine attendance status
    let status = 'present';
    const now = new Date();
    const sessionStart = new Date(`${session.session_date} ${session.start_time}`);
    const bufferMinutes = 10; // Allow 10 minutes buffer
    
    if (now > new Date(sessionStart.getTime() + bufferMinutes * 60000)) {
      status = 'late';
    }

    // Check for proxy attempts
    let isProxySuspected = false;
    let proxyReason = '';

    if (!faceVerified && process.env.ENABLE_FACE_VERIFICATION === 'true') {
      isProxySuspected = true;
      proxyReason = 'Face verification failed';
    }

    if (!locationVerified) {
      isProxySuspected = true;
      proxyReason += (proxyReason ? '; ' : '') + `Location verification failed (${Math.round(distanceFromClass)}m away)`;
    }

    // Insert attendance record
    const attendanceResult = await client.query(`
      INSERT INTO attendance (
        student_id, session_id, status, marked_at, latitude, longitude,
        distance_from_class, face_verified, gps_verified, device_info,
        ip_address, user_agent, is_proxy_suspected, proxy_reason,
        verification_flags, teacher_approved
      ) VALUES ($1, $2, $3, NOW(), $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
      RETURNING *
    `, [
      req.user.id,
      sessionId,
      status,
      latitude,
      longitude,
      distanceFromClass,
      faceVerified,
      locationVerified,
      JSON.stringify(deviceInfo),
      req.ip,
      req.get('User-Agent'),
      isProxySuspected,
      proxyReason,
      JSON.stringify(verificationFlags),
      !isProxySuspected // Auto-approve if not suspected
    ]);

    // Update session present count
    await client.query(`
      UPDATE sessions SET present_students = (
        SELECT COUNT(*) FROM attendance 
        WHERE session_id = $1 AND status IN ('present', 'late')
      ) WHERE id = $1
    `, [sessionId]);

    await client.query('COMMIT');

    res.json({
      message: 'Attendance marked successfully',
      attendance: attendanceResult.rows[0],
      warnings: isProxySuspected ? [proxyReason] : []
    });

  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Mark attendance error:', error);
    res.status(500).json({ error: 'Internal server error' });
  } finally {
    client.release();
  }
});

// Teacher routes
app.post('/api/teacher/session/start', authenticateToken, requireRole(['teacher']), async (req, res) => {
  try {
    const {
      subjectId,
      location,
      latitude,
      longitude,
      durationMinutes = 60
    } = req.body;

    // Verify teacher teaches this subject
    const subjectResult = await pool.query(`
      SELECT s.*, sec.name as section_name 
      FROM subjects s
      JOIN teacher_subjects ts ON s.id = ts.subject_id
      JOIN sections sec ON s.section_id = sec.id
      WHERE s.id = $1 AND ts.teacher_id = $2
    `, [subjectId, req.user.id]);

    if (!subjectResult.rows[0]) {
      return res.status(403).json({ error: 'Not authorized to teach this subject' });
    }

    const subject = subjectResult.rows[0];

    // Generate QR token and expiry
    const qrToken = generateQRToken();
    const qrExpiresAt = new Date(Date.now() + 2 * 60 * 1000); // 2 minutes

    // Create session
    const sessionResult = await pool.query(`
      INSERT INTO sessions (
        teacher_id, subject_id, section_id, session_date, start_time,
        duration_minutes, location, qr_token, qr_expires_at,
        latitude, longitude, status, total_students
      ) VALUES ($1, $2, $3, CURRENT_DATE, CURRENT_TIME, $4, $5, $6, $7, $8, $9, 'active',
        (SELECT COUNT(*) FROM students WHERE section_id = $3 AND is_active = true))
      RETURNING *
    `, [
      req.user.id,
      subjectId,
      subject.section_id,
      durationMinutes,
      location,
      qrToken,
      qrExpiresAt,
      latitude,
      longitude
    ]);

    const session = sessionResult.rows[0];

    // Generate QR code
    const qrData = {
      sessionId: session.id,
      token: qrToken,
      expiresAt: qrExpiresAt.toISOString(),
      subject: subject.name,
      section: subject.section_name,
      latitude: session.latitude,
      longitude: session.longitude,
      geofenceRadius: 100 // Default radius
    };

    const qrCodeDataURL = await QRCode.toDataURL(JSON.stringify(qrData));

    res.json({
      session: {
        ...session,
        subject_name: subject.name,
        section_name: subject.section_name
      },
      qrCode: qrCodeDataURL,
      qrData,
      expiresAt: qrExpiresAt
    });

  } catch (error) {
    console.error('Start session error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/teacher/session/:sessionId/refresh-qr', authenticateToken, requireRole(['teacher']), async (req, res) => {
  try {
    const { sessionId } = req.params;

    // Verify session belongs to teacher
    const sessionResult = await pool.query(`
      SELECT s.*, sub.name as subject_name, sec.name as section_name,
             b.geofence_radius
      FROM sessions s
      JOIN subjects sub ON s.subject_id = sub.id
      JOIN sections sec ON sub.section_id = sec.id
      JOIN branches b ON sec.branch_id = b.id
      WHERE s.id = $1 AND s.teacher_id = $2 AND s.status = 'active'
    `, [sessionId, req.user.id]);

    if (!sessionResult.rows[0]) {
      return res.status(404).json({ error: 'Session not found or not active' });
    }

    const session = sessionResult.rows[0];

    // Generate new QR token
    const qrToken = generateQRToken();
    const qrExpiresAt = new Date(Date.now() + 2 * 60 * 1000);

    await pool.query(`
      UPDATE sessions SET qr_token = $1, qr_expires_at = $2
      WHERE id = $3
    `, [qrToken, qrExpiresAt, sessionId]);

    const qrData = {
      sessionId: parseInt(sessionId),
      token: qrToken,
      expiresAt: qrExpiresAt.toISOString(),
      subject: session.subject_name,
      section: session.section_name,
      latitude: session.latitude,
      longitude: session.longitude,
      geofenceRadius: session.geofence_radius
    };

    const qrCodeDataURL = await QRCode.toDataURL(JSON.stringify(qrData));

    res.json({
      qrCode: qrCodeDataURL,
      qrData,
      expiresAt: qrExpiresAt
    });

  } catch (error) {
    console.error('Refresh QR error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/teacher/session/:sessionId/attendance', authenticateToken, requireRole(['teacher']), async (req, res) => {
  try {
    const { sessionId } = req.params;

    const attendanceResult = await pool.query(`
      SELECT a.*, s.name as student_name, s.student_id, s.roll_number
      FROM attendance a
      RIGHT JOIN students s ON a.student_id = s.id
      JOIN sessions sess ON sess.subject_id IN (
        SELECT subject_id FROM subjects WHERE section_id = s.section_id
      )
      WHERE sess.id = $1 AND sess.teacher_id = $2 AND s.is_active = true
      ORDER BY s.roll_number
    `, [sessionId, req.user.id]);

    res.json(attendanceResult.rows);
  } catch (error) {
    console.error('Session attendance error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Admin routes (basic examples)
app.get('/api/admin/stats', authenticateToken, requireRole(['admin', 'super_admin']), async (req, res) => {
  try {
    const stats = await Promise.all([
      pool.query('SELECT COUNT(*) as total_students FROM students WHERE is_active = true'),
      pool.query('SELECT COUNT(*) as total_teachers FROM teachers WHERE is_active = true'),
      pool.query('SELECT COUNT(*) as total_sessions FROM sessions WHERE session_date = CURRENT_DATE'),
      pool.query(`SELECT COUNT(*) as present_today FROM attendance a 
                  JOIN sessions s ON a.session_id = s.id 
                  WHERE s.session_date = CURRENT_DATE AND a.status IN ('present', 'late')`)
    ]);

    res.json({
      totalStudents: parseInt(stats[0].rows[0].total_students),
      totalTeachers: parseInt(stats[1].rows[0].total_teachers),
      todaySessions: parseInt(stats[2].rows[0].total_sessions),
      todayPresent: parseInt(stats[3].rows[0].present_today)
    });
  } catch (error) {
    console.error('Admin stats error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ error: 'Something went wrong!' });
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({ error: 'Endpoint not found' });
});

app.listen(port, () => {
  console.log(`🚀 Server running on port ${port}`);
  console.log(`📊 Environment: ${process.env.NODE_ENV || 'development'}`);
});