// Security utilities for college attendance system
// Handles device binding, geofencing, liveness detection, and anti-proxy measures

import CryptoJS from 'crypto-js';

class SecurityManager {
  constructor() {
    this.deviceFingerprint = null;
    this.encryptionKey = 'attendance-security-key-2023';
  }

  // Device Fingerprinting and Binding
  async generateDeviceFingerprint() {
    if (this.deviceFingerprint) {
      return this.deviceFingerprint;
    }

    const fingerprint = {
      userAgent: navigator.userAgent,
      platform: navigator.platform,
      language: navigator.language,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      screen: {
        width: screen.width,
        height: screen.height,
        colorDepth: screen.colorDepth
      },
      hardware: {
        deviceMemory: navigator.deviceMemory || 'unknown',
        hardwareConcurrency: navigator.hardwareConcurrency || 'unknown'
      }
    };

    // Add WebGL fingerprint if available
    try {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
      if (gl) {
        const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
        if (debugInfo) {
          fingerprint.webgl = {
            vendor: gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL),
            renderer: gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL)
          };
        }
      }
    } catch (error) {
      console.warn('WebGL fingerprinting failed:', error);
    }

    // Add canvas fingerprint
    try {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      ctx.textBaseline = 'top';
      ctx.font = '14px Arial';
      ctx.fillText('Device fingerprint test 🔐', 2, 2);
      fingerprint.canvas = canvas.toDataURL().slice(-100); // Last 100 chars
    } catch (error) {
      console.warn('Canvas fingerprinting failed:', error);
    }

    // Create hash of fingerprint data
    const fingerprintString = JSON.stringify(fingerprint);
    this.deviceFingerprint = CryptoJS.SHA256(fingerprintString).toString();
    
    return this.deviceFingerprint;
  }

  async validateDeviceBinding(storedDeviceId) {
    const currentFingerprint = await this.generateDeviceFingerprint();
    
    if (!storedDeviceId) {
      // First time binding
      return { valid: true, action: 'bind', deviceId: currentFingerprint };
    }
    
    if (storedDeviceId === currentFingerprint) {
      return { valid: true, action: 'continue', deviceId: currentFingerprint };
    }
    
    return { 
      valid: false, 
      action: 'block', 
      reason: 'Device fingerprint mismatch',
      currentDevice: currentFingerprint,
      storedDevice: storedDeviceId
    };
  }

  // Geofencing and Location Validation
  calculateDistance(lat1, lon1, lat2, lon2) {
    const R = 6371e3; // Earth's radius in meters
    const φ1 = (lat1 * Math.PI) / 180;
    const φ2 = (lat2 * Math.PI) / 180;
    const Δφ = ((lat2 - lat1) * Math.PI) / 180;
    const Δλ = ((lon2 - lon1) * Math.PI) / 180;

    const a =
      Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
      Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

    return R * c; // Distance in meters
  }

  async validateGeofence(currentLat, currentLon, targetLat, targetLon, radiusMeters = 100) {
    if (!currentLat || !currentLon || !targetLat || !targetLon) {
      return { valid: false, reason: 'Missing coordinates' };
    }

    const distance = this.calculateDistance(currentLat, currentLon, targetLat, targetLon);
    
    return {
      valid: distance <= radiusMeters,
      distance: Math.round(distance),
      radius: radiusMeters,
      reason: distance > radiusMeters ? `Too far: ${Math.round(distance)}m away` : null
    };
  }

  async getCurrentLocation(options = {}) {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        reject(new Error('Geolocation not supported'));
        return;
      }

      const defaultOptions = {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 60000, // 1 minute
        ...options
      };

      navigator.geolocation.getCurrentPosition(
        (position) => {
          resolve({
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            accuracy: position.coords.accuracy,
            timestamp: position.timestamp
          });
        },
        (error) => {
          let message;
          switch (error.code) {
            case error.PERMISSION_DENIED:
              message = 'Location access denied by user';
              break;
            case error.POSITION_UNAVAILABLE:
              message = 'Location information unavailable';
              break;
            case error.TIMEOUT:
              message = 'Location request timed out';
              break;
            default:
              message = 'Unknown location error';
              break;
          }
          reject(new Error(message));
        },
        defaultOptions
      );
    });
  }

  // Face Recognition Security
  async validateFaceLiveness(detections) {
    if (!detections || detections.length === 0) {
      return { valid: false, reason: 'No face detected' };
    }

    const detection = detections[0];
    const expressions = detection.expressions;

    // Check for multiple liveness indicators
    const livenessChecks = {
      faceQuality: detection.detection.score > 0.7,
      eyesOpen: !expressions.neutral || expressions.neutral < 0.8,
      expressionChange: expressions.happy > 0.2 || expressions.surprised > 0.2 || expressions.sad > 0.2,
      faceSize: detection.detection.box.width > 100 && detection.detection.box.height > 100
    };

    const passedChecks = Object.values(livenessChecks).filter(Boolean).length;
    const isLive = passedChecks >= 2;

    return {
      valid: isLive,
      confidence: detection.detection.score,
      checks: livenessChecks,
      passedChecks,
      reason: !isLive ? 'Liveness check failed' : null
    };
  }

  // QR Code Security
  generateSecureQRToken() {
    const timestamp = Date.now();
    const randomBytes = CryptoJS.lib.WordArray.random(16);
    const tokenData = {
      timestamp,
      random: randomBytes.toString(),
      checksum: CryptoJS.SHA256(timestamp + randomBytes.toString()).toString().slice(0, 8)
    };
    
    return CryptoJS.AES.encrypt(JSON.stringify(tokenData), this.encryptionKey).toString();
  }

  validateQRToken(encryptedToken, maxAgeMinutes = 2) {
    try {
      const decryptedBytes = CryptoJS.AES.decrypt(encryptedToken, this.encryptionKey);
      const tokenData = JSON.parse(decryptedBytes.toString(CryptoJS.enc.Utf8));
      
      // Verify checksum
      const expectedChecksum = CryptoJS.SHA256(tokenData.timestamp + tokenData.random).toString().slice(0, 8);
      if (tokenData.checksum !== expectedChecksum) {
        return { valid: false, reason: 'Token integrity check failed' };
      }
      
      // Check expiry
      const age = Date.now() - tokenData.timestamp;
      const maxAge = maxAgeMinutes * 60 * 1000;
      
      if (age > maxAge) {
        return { valid: false, reason: 'Token expired', age: Math.round(age / 1000) };
      }
      
      return { valid: true, age: Math.round(age / 1000) };
    } catch (error) {
      return { valid: false, reason: 'Invalid token format' };
    }
  }

  // Session Security
  generateSessionToken(sessionData) {
    const payload = {
      ...sessionData,
      generated: Date.now(),
      nonce: CryptoJS.lib.WordArray.random(8).toString()
    };
    
    return CryptoJS.AES.encrypt(JSON.stringify(payload), this.encryptionKey).toString();
  }

  validateSessionToken(encryptedToken, maxAgeMinutes = 60) {
    try {
      const decryptedBytes = CryptoJS.AES.decrypt(encryptedToken, this.encryptionKey);
      const sessionData = JSON.parse(decryptedBytes.toString(CryptoJS.enc.Utf8));
      
      const age = Date.now() - sessionData.generated;
      const maxAge = maxAgeMinutes * 60 * 1000;
      
      if (age > maxAge) {
        return { valid: false, reason: 'Session expired' };
      }
      
      return { valid: true, data: sessionData };
    } catch (error) {
      return { valid: false, reason: 'Invalid session token' };
    }
  }

  // Anti-Proxy Detection
  async detectProxyAttempts(attendanceData) {
    const suspiciousActivities = [];
    
    // Check for rapid successive attempts
    const lastAttempts = await this.getRecentAttempts(attendanceData.studentId);
    if (lastAttempts.length > 3) {
      const timeDiffs = lastAttempts.map((attempt, index) => {
        if (index === 0) return null;
        return attempt.timestamp - lastAttempts[index - 1].timestamp;
      }).filter(Boolean);
      
      const avgTimeDiff = timeDiffs.reduce((a, b) => a + b, 0) / timeDiffs.length;
      if (avgTimeDiff < 30000) { // Less than 30 seconds apart
        suspiciousActivities.push('Rapid successive attempts');
      }
    }

    // Check for impossible location changes
    if (lastAttempts.length > 0) {
      const lastAttempt = lastAttempts[0];
      if (lastAttempt.latitude && lastAttempt.longitude && 
          attendanceData.latitude && attendanceData.longitude) {
        const distance = this.calculateDistance(
          lastAttempt.latitude, lastAttempt.longitude,
          attendanceData.latitude, attendanceData.longitude
        );
        const timeDiff = Date.now() - lastAttempt.timestamp;
        const maxPossibleSpeed = 100; // 100 m/s (unrealistic walking speed)
        
        if (distance > (maxPossibleSpeed * timeDiff / 1000)) {
          suspiciousActivities.push('Impossible location change');
        }
      }
    }

    // Check device consistency
    const deviceCheck = await this.validateDeviceBinding(attendanceData.deviceId);
    if (!deviceCheck.valid) {
      suspiciousActivities.push('Device fingerprint mismatch');
    }

    // Check for missing biometric verification
    if (!attendanceData.faceVerified) {
      suspiciousActivities.push('No biometric verification');
    }

    return {
      isSuspicious: suspiciousActivities.length > 0,
      activities: suspiciousActivities,
      riskScore: Math.min(suspiciousActivities.length * 25, 100)
    };
  }

  async getRecentAttempts(studentId, hoursBack = 24) {
    // This would typically query the database
    // For now, return from localStorage as example
    const key = `attendance_attempts_${studentId}`;
    const stored = localStorage.getItem(key);
    
    if (!stored) return [];
    
    const attempts = JSON.parse(stored);
    const cutoffTime = Date.now() - (hoursBack * 60 * 60 * 1000);
    
    return attempts.filter(attempt => attempt.timestamp > cutoffTime);
  }

  async recordAttempt(studentId, attemptData) {
    const key = `attendance_attempts_${studentId}`;
    const stored = localStorage.getItem(key);
    const attempts = stored ? JSON.parse(stored) : [];
    
    attempts.unshift({
      ...attemptData,
      timestamp: Date.now()
    });
    
    // Keep only last 50 attempts
    attempts.splice(50);
    
    localStorage.setItem(key, JSON.stringify(attempts));
  }

  // Network Security
  async validateNetworkConditions() {
    const conditions = {
      connectionType: 'unknown',
      isVPN: false,
      isProxy: false,
      rtt: null,
      downlink: null
    };

    // Check network connection type
    if ('connection' in navigator) {
      const connection = navigator.connection;
      conditions.connectionType = connection.effectiveType || connection.type || 'unknown';
      conditions.rtt = connection.rtt;
      conditions.downlink = connection.downlink;
    }

    // Basic VPN/Proxy detection (not foolproof)
    try {
      const response = await fetch('/api/network-info');
      const networkInfo = await response.json();
      
      conditions.isVPN = networkInfo.isVPN || false;
      conditions.isProxy = networkInfo.isProxy || false;
    } catch (error) {
      console.warn('Network validation failed:', error);
    }

    return conditions;
  }

  // Data Encryption for Offline Storage
  encryptData(data) {
    return CryptoJS.AES.encrypt(JSON.stringify(data), this.encryptionKey).toString();
  }

  decryptData(encryptedData) {
    try {
      const decryptedBytes = CryptoJS.AES.decrypt(encryptedData, this.encryptionKey);
      return JSON.parse(decryptedBytes.toString(CryptoJS.enc.Utf8));
    } catch (error) {
      console.error('Decryption failed:', error);
      return null;
    }
  }

  // Rate Limiting
  checkRateLimit(action, maxAttempts = 5, windowMinutes = 15) {
    const key = `rate_limit_${action}`;
    const now = Date.now();
    const windowMs = windowMinutes * 60 * 1000;
    
    let attempts = JSON.parse(localStorage.getItem(key) || '[]');
    
    // Remove old attempts outside the window
    attempts = attempts.filter(timestamp => now - timestamp < windowMs);
    
    if (attempts.length >= maxAttempts) {
      const oldestAttempt = Math.min(...attempts);
      const resetTime = oldestAttempt + windowMs;
      return {
        allowed: false,
        remaining: 0,
        resetTime,
        message: `Too many attempts. Try again after ${new Date(resetTime).toLocaleTimeString()}`
      };
    }
    
    // Record this attempt
    attempts.push(now);
    localStorage.setItem(key, JSON.stringify(attempts));
    
    return {
      allowed: true,
      remaining: maxAttempts - attempts.length,
      resetTime: now + windowMs
    };
  }
}

// Export singleton instance
export const securityManager = new SecurityManager();

// Utility functions
export const securityUtils = {
  // Generate secure random string
  generateSecureRandom(length = 32) {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    let result = '';
    for (let i = 0; i < length; i++) {
      result += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return result;
  },

  // Validate input for XSS prevention
  sanitizeInput(input) {
    if (typeof input !== 'string') return input;
    
    return input
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#x27;')
      .replace(/\//g, '&#x2F;');
  },

  // Check if running in secure context
  isSecureContext() {
    return window.isSecureContext && 
           (location.protocol === 'https:' || location.hostname === 'localhost');
  },

  // Generate CSP-compliant nonce
  generateNonce() {
    const array = new Uint8Array(16);
    crypto.getRandomValues(array);
    return btoa(String.fromCharCode.apply(null, array));
  }
};