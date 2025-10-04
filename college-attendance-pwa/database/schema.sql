-- College Attendance System Database Schema
-- Supports PostgreSQL, MySQL, and SQLite

-- Branches table
CREATE TABLE branches (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    code VARCHAR(10) UNIQUE NOT NULL,
    address TEXT,
    latitude DECIMAL(10, 8),
    longitude DECIMAL(11, 8),
    geofence_radius INTEGER DEFAULT 100, -- meters
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Sections table
CREATE TABLE sections (
    id SERIAL PRIMARY KEY,
    branch_id INTEGER REFERENCES branches(id) ON DELETE CASCADE,
    name VARCHAR(50) NOT NULL,
    code VARCHAR(10) NOT NULL,
    year INTEGER NOT NULL,
    semester INTEGER NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(branch_id, code)
);

-- Subjects table
CREATE TABLE subjects (
    id SERIAL PRIMARY KEY,
    section_id INTEGER REFERENCES sections(id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    code VARCHAR(20) NOT NULL,
    credits INTEGER DEFAULT 3,
    type VARCHAR(20) DEFAULT 'theory', -- theory, practical, lab
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(section_id, code)
);

-- Teachers table
CREATE TABLE teachers (
    id SERIAL PRIMARY KEY,
    employee_id VARCHAR(20) UNIQUE NOT NULL,
    name VARCHAR(100) NOT NULL,
    email VARCHAR(100) UNIQUE NOT NULL,
    phone VARCHAR(15),
    password_hash VARCHAR(255) NOT NULL,
    branch_id INTEGER REFERENCES branches(id),
    department VARCHAR(50),
    is_active BOOLEAN DEFAULT true,
    last_login TIMESTAMP,
    device_id VARCHAR(255), -- for device binding
    face_encoding TEXT, -- JSON string of face encoding
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Teacher-Subject mapping
CREATE TABLE teacher_subjects (
    id SERIAL PRIMARY KEY,
    teacher_id INTEGER REFERENCES teachers(id) ON DELETE CASCADE,
    subject_id INTEGER REFERENCES subjects(id) ON DELETE CASCADE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(teacher_id, subject_id)
);

-- Students table
CREATE TABLE students (
    id SERIAL PRIMARY KEY,
    student_id VARCHAR(20) UNIQUE NOT NULL,
    roll_number VARCHAR(20) NOT NULL,
    name VARCHAR(100) NOT NULL,
    email VARCHAR(100) UNIQUE,
    phone VARCHAR(15),
    password_hash VARCHAR(255) NOT NULL,
    section_id INTEGER REFERENCES sections(id),
    year INTEGER NOT NULL,
    semester INTEGER NOT NULL,
    is_active BOOLEAN DEFAULT true,
    last_login TIMESTAMP,
    device_id VARCHAR(255), -- for device binding
    face_encoding TEXT, -- JSON string of face encoding
    profile_image_url VARCHAR(500),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(section_id, roll_number)
);

-- Sessions table (class sessions)
CREATE TABLE sessions (
    id SERIAL PRIMARY KEY,
    teacher_id INTEGER REFERENCES teachers(id),
    subject_id INTEGER REFERENCES subjects(id),
    section_id INTEGER REFERENCES sections(id),
    session_date DATE NOT NULL,
    start_time TIME NOT NULL,
    end_time TIME,
    duration_minutes INTEGER DEFAULT 60,
    session_type VARCHAR(20) DEFAULT 'regular', -- regular, makeup, extra
    location VARCHAR(100),
    qr_token VARCHAR(255) UNIQUE,
    qr_expires_at TIMESTAMP,
    latitude DECIMAL(10, 8),
    longitude DECIMAL(11, 8),
    is_active BOOLEAN DEFAULT true,
    status VARCHAR(20) DEFAULT 'scheduled', -- scheduled, active, completed, cancelled
    total_students INTEGER DEFAULT 0,
    present_students INTEGER DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Attendance table
CREATE TABLE attendance (
    id SERIAL PRIMARY KEY,
    student_id INTEGER REFERENCES students(id),
    session_id INTEGER REFERENCES sessions(id),
    status VARCHAR(20) NOT NULL DEFAULT 'absent', -- present, absent, late, excused
    marked_at TIMESTAMP,
    latitude DECIMAL(10, 8),
    longitude DECIMAL(11, 8),
    distance_from_class DECIMAL(8, 2), -- meters
    face_verified BOOLEAN DEFAULT false,
    face_confidence DECIMAL(5, 4), -- 0.0000 to 1.0000
    gps_verified BOOLEAN DEFAULT false,
    device_info TEXT, -- JSON string
    ip_address INET,
    user_agent TEXT,
    is_proxy_suspected BOOLEAN DEFAULT false,
    proxy_reason TEXT,
    verification_flags TEXT, -- JSON array of verification methods used
    sync_status VARCHAR(20) DEFAULT 'synced', -- synced, pending, failed
    offline_marked_at TIMESTAMP,
    teacher_approved BOOLEAN DEFAULT true,
    approval_notes TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(student_id, session_id)
);

-- Offline queue for sync
CREATE TABLE offline_queue (
    id SERIAL PRIMARY KEY,
    student_id INTEGER REFERENCES students(id),
    session_id INTEGER,
    data_type VARCHAR(50) NOT NULL, -- attendance, face_encoding, etc.
    payload TEXT NOT NULL, -- JSON string
    attempts INTEGER DEFAULT 0,
    max_attempts INTEGER DEFAULT 3,
    status VARCHAR(20) DEFAULT 'pending', -- pending, synced, failed
    error_message TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    last_attempt_at TIMESTAMP,
    synced_at TIMESTAMP
);

-- Admin users table
CREATE TABLE admins (
    id SERIAL PRIMARY KEY,
    username VARCHAR(50) UNIQUE NOT NULL,
    name VARCHAR(100) NOT NULL,
    email VARCHAR(100) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    role VARCHAR(20) DEFAULT 'admin', -- admin, super_admin
    permissions TEXT, -- JSON array
    branch_id INTEGER REFERENCES branches(id),
    is_active BOOLEAN DEFAULT true,
    last_login TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Audit log table
CREATE TABLE audit_logs (
    id SERIAL PRIMARY KEY,
    user_type VARCHAR(20) NOT NULL, -- student, teacher, admin
    user_id INTEGER NOT NULL,
    action VARCHAR(100) NOT NULL,
    entity_type VARCHAR(50),
    entity_id INTEGER,
    old_values TEXT, -- JSON string
    new_values TEXT, -- JSON string
    ip_address INET,
    user_agent TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- System settings table
CREATE TABLE system_settings (
    id SERIAL PRIMARY KEY,
    key VARCHAR(100) UNIQUE NOT NULL,
    value TEXT,
    description TEXT,
    is_public BOOLEAN DEFAULT false,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Notifications table
CREATE TABLE notifications (
    id SERIAL PRIMARY KEY,
    user_type VARCHAR(20) NOT NULL,
    user_id INTEGER NOT NULL,
    title VARCHAR(200) NOT NULL,
    message TEXT NOT NULL,
    type VARCHAR(50) DEFAULT 'info', -- info, warning, error, success
    is_read BOOLEAN DEFAULT false,
    read_at TIMESTAMP,
    expires_at TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Indexes for performance
CREATE INDEX idx_sessions_date ON sessions(session_date);
CREATE INDEX idx_sessions_teacher ON sessions(teacher_id);
CREATE INDEX idx_sessions_subject ON sessions(subject_id);
CREATE INDEX idx_sessions_qr_token ON sessions(qr_token);
CREATE INDEX idx_attendance_session ON attendance(session_id);
CREATE INDEX idx_attendance_student ON attendance(student_id);
CREATE INDEX idx_attendance_status ON attendance(status);
CREATE INDEX idx_attendance_marked_at ON attendance(marked_at);
CREATE INDEX idx_students_section ON students(section_id);
CREATE INDEX idx_students_student_id ON students(student_id);
CREATE INDEX idx_offline_queue_status ON offline_queue(status);
CREATE INDEX idx_offline_queue_created_at ON offline_queue(created_at);

-- Insert default system settings
INSERT INTO system_settings (key, value, description, is_public) VALUES
('app_name', 'College Attendance System', 'Application name', true),
('qr_expiry_minutes', '2', 'QR code expiry time in minutes', false),
('geofence_default_radius', '100', 'Default geofence radius in meters', false),
('face_recognition_threshold', '0.6', 'Minimum confidence for face recognition', false),
('max_offline_days', '7', 'Maximum days to keep offline data', false),
('attendance_buffer_minutes', '10', 'Minutes after class start to mark attendance', false),
('enable_liveness_detection', 'true', 'Enable face liveness detection', false),
('enable_device_binding', 'true', 'Enable one device per student', false),
('sync_interval_minutes', '5', 'Offline sync interval in minutes', false),
('maintenance_mode', 'false', 'Enable maintenance mode', true);

-- Sample data for testing
INSERT INTO branches (name, code, address, latitude, longitude) VALUES
('Main Campus', 'MAIN', '123 University Street, City', 12.971599, 77.594566),
('North Campus', 'NORTH', '456 College Road, City', 12.981599, 77.604566);

INSERT INTO sections (branch_id, name, code, year, semester) VALUES
(1, 'Computer Science A', 'CSE-A', 3, 5),
(1, 'Computer Science B', 'CSE-B', 3, 5),
(1, 'Information Technology', 'IT', 2, 3);

INSERT INTO subjects (section_id, name, code, credits, type) VALUES
(1, 'Database Management Systems', 'CS501', 4, 'theory'),
(1, 'Software Engineering', 'CS502', 3, 'theory'),
(1, 'DBMS Lab', 'CS503', 2, 'lab'),
(2, 'Database Management Systems', 'CS501', 4, 'theory'),
(3, 'Data Structures', 'CS301', 4, 'theory');