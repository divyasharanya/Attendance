import { openDB } from 'idb';

const DB_NAME = 'CollegeAttendanceDB';
const DB_VERSION = 1;

// IndexedDB schema
const dbSchema = {
  attendance: {
    keyPath: 'id',
    indexes: [
      { name: 'sessionId', keyPath: 'sessionId' },
      { name: 'timestamp', keyPath: 'timestamp' },
      { name: 'syncStatus', keyPath: 'syncStatus' }
    ]
  },
  sessions: {
    keyPath: 'id',
    indexes: [
      { name: 'teacherId', keyPath: 'teacherId' },
      { name: 'date', keyPath: 'sessionDate' },
      { name: 'status', keyPath: 'status' }
    ]
  },
  students: {
    keyPath: 'id',
    indexes: [
      { name: 'studentId', keyPath: 'studentId' },
      { name: 'sectionId', keyPath: 'sectionId' }
    ]
  },
  syncQueue: {
    keyPath: 'id',
    indexes: [
      { name: 'type', keyPath: 'type' },
      { name: 'status', keyPath: 'status' },
      { name: 'timestamp', keyPath: 'timestamp' }
    ]
  },
  appData: {
    keyPath: 'key'
  }
};

class OfflineStorage {
  constructor() {
    this.db = null;
    this.isInitialized = false;
  }

  async init() {
    if (this.isInitialized) return this.db;

    try {
      this.db = await openDB(DB_NAME, DB_VERSION, {
        upgrade(db, oldVersion, newVersion, transaction) {
          // Create object stores
          Object.entries(dbSchema).forEach(([storeName, config]) => {
            if (!db.objectStoreNames.contains(storeName)) {
              const store = db.createObjectStore(storeName, { 
                keyPath: config.keyPath,
                autoIncrement: config.keyPath === 'id'
              });

              // Create indexes
              if (config.indexes) {
                config.indexes.forEach(index => {
                  store.createIndex(index.name, index.keyPath, { unique: false });
                });
              }
            }
          });
        },
        blocked() {
          console.warn('Database upgrade blocked');
        },
        blocking() {
          console.warn('Database blocking');
        }
      });

      this.isInitialized = true;
      return this.db;
    } catch (error) {
      console.error('Failed to initialize IndexedDB:', error);
      throw error;
    }
  }

  // Attendance operations
  async storeAttendance(attendanceData) {
    const db = await this.init();
    
    const attendanceRecord = {
      ...attendanceData,
      id: Date.now() + Math.random(), // Temporary ID for offline records
      syncStatus: 'pending',
      offlineCreated: true,
      timestamp: attendanceData.timestamp || new Date().toISOString()
    };

    const tx = db.transaction(['attendance', 'syncQueue'], 'readwrite');
    
    try {
      // Store attendance record
      await tx.objectStore('attendance').add(attendanceRecord);
      
      // Add to sync queue
      await tx.objectStore('syncQueue').add({
        type: 'attendance',
        action: 'create',
        data: attendanceRecord,
        status: 'pending',
        timestamp: new Date().toISOString(),
        attempts: 0,
        maxAttempts: 3
      });

      await tx.done;
      return attendanceRecord;
    } catch (error) {
      console.error('Failed to store attendance offline:', error);
      throw error;
    }
  }

  async getAttendanceHistory(studentId, limit = 50) {
    const db = await this.init();
    
    try {
      const tx = db.transaction('attendance', 'readonly');
      const store = tx.objectStore('attendance');
      const allRecords = await store.getAll();
      
      // Filter by student and sort by timestamp
      const studentRecords = allRecords
        .filter(record => record.studentId === studentId)
        .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
        .slice(0, limit);

      return studentRecords;
    } catch (error) {
      console.error('Failed to get attendance history:', error);
      return [];
    }
  }

  async getPendingAttendance() {
    const db = await this.init();
    
    try {
      const tx = db.transaction('syncQueue', 'readonly');
      const index = tx.objectStore('syncQueue').index('status');
      const pendingItems = await index.getAll('pending');
      
      return pendingItems.filter(item => item.type === 'attendance');
    } catch (error) {
      console.error('Failed to get pending attendance:', error);
      return [];
    }
  }

  // Session operations
  async storeSession(sessionData) {
    const db = await this.init();
    
    try {
      const tx = db.transaction('sessions', 'readwrite');
      await tx.objectStore('sessions').put(sessionData);
      await tx.done;
      return sessionData;
    } catch (error) {
      console.error('Failed to store session:', error);
      throw error;
    }
  }

  async getActiveSessions(teacherId) {
    const db = await this.init();
    
    try {
      const tx = db.transaction('sessions', 'readonly');
      const index = tx.objectStore('sessions').index('teacherId');
      const sessions = await index.getAll(teacherId);
      
      return sessions.filter(session => session.status === 'active');
    } catch (error) {
      console.error('Failed to get active sessions:', error);
      return [];
    }
  }

  // Student data operations
  async storeStudentData(studentData) {
    const db = await this.init();
    
    try {
      const tx = db.transaction('students', 'readwrite');
      await tx.objectStore('students').put(studentData);
      await tx.done;
      return studentData;
    } catch (error) {
      console.error('Failed to store student data:', error);
      throw error;
    }
  }

  async getStudentData(studentId) {
    const db = await this.init();
    
    try {
      const tx = db.transaction('students', 'readonly');
      const index = tx.objectStore('students').index('studentId');
      const student = await index.get(studentId);
      return student;
    } catch (error) {
      console.error('Failed to get student data:', error);
      return null;
    }
  }

  // Sync operations
  async markSyncComplete(syncId, result) {
    const db = await this.init();
    
    try {
      const tx = db.transaction(['syncQueue', 'attendance'], 'readwrite');
      const syncStore = tx.objectStore('syncQueue');
      const attendanceStore = tx.objectStore('attendance');
      
      // Get the sync item
      const syncItem = await syncStore.get(syncId);
      if (!syncItem) return;

      if (result.success) {
        // Mark as synced
        syncItem.status = 'synced';
        syncItem.syncedAt = new Date().toISOString();
        syncItem.serverResponse = result.data;
        
        // Update the original attendance record if it exists
        if (syncItem.type === 'attendance' && result.data.id) {
          const attendanceRecord = await attendanceStore.get(syncItem.data.id);
          if (attendanceRecord) {
            attendanceRecord.syncStatus = 'synced';
            attendanceRecord.serverId = result.data.id;
            await attendanceStore.put(attendanceRecord);
          }
        }
      } else {
        // Mark as failed and increment attempts
        syncItem.attempts = (syncItem.attempts || 0) + 1;
        syncItem.status = syncItem.attempts >= syncItem.maxAttempts ? 'failed' : 'pending';
        syncItem.lastError = result.error;
        syncItem.lastAttempt = new Date().toISOString();
      }

      await syncStore.put(syncItem);
      await tx.done;
    } catch (error) {
      console.error('Failed to mark sync complete:', error);
    }
  }

  async getSyncQueue() {
    const db = await this.init();
    
    try {
      const tx = db.transaction('syncQueue', 'readonly');
      const store = tx.objectStore('syncQueue');
      const allItems = await store.getAll();
      
      // Return pending items sorted by timestamp
      return allItems
        .filter(item => item.status === 'pending')
        .sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
    } catch (error) {
      console.error('Failed to get sync queue:', error);
      return [];
    }
  }

  async clearSyncedItems(olderThanDays = 7) {
    const db = await this.init();
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - olderThanDays);
    
    try {
      const tx = db.transaction(['syncQueue', 'attendance'], 'readwrite');
      const syncStore = tx.objectStore('syncQueue');
      const attendanceStore = tx.objectStore('attendance');
      
      // Get all synced items older than cutoff
      const syncedItems = await syncStore.index('status').getAll('synced');
      const itemsToDelete = syncedItems.filter(item => 
        item.syncedAt && new Date(item.syncedAt) < cutoffDate
      );

      // Delete old synced items
      await Promise.all(itemsToDelete.map(item => syncStore.delete(item.id)));
      
      // Also clean up old attendance records that are synced
      const allAttendance = await attendanceStore.getAll();
      const oldAttendance = allAttendance.filter(record => 
        record.syncStatus === 'synced' && 
        new Date(record.timestamp) < cutoffDate
      );
      
      await Promise.all(oldAttendance.map(record => attendanceStore.delete(record.id)));
      
      await tx.done;
      
      console.log(`Cleaned up ${itemsToDelete.length} sync items and ${oldAttendance.length} attendance records`);
    } catch (error) {
      console.error('Failed to clean up old data:', error);
    }
  }

  // App data operations (settings, cache, etc.)
  async setAppData(key, value) {
    const db = await this.init();
    
    try {
      const tx = db.transaction('appData', 'readwrite');
      await tx.objectStore('appData').put({ key, value, timestamp: new Date().toISOString() });
      await tx.done;
    } catch (error) {
      console.error('Failed to set app data:', error);
    }
  }

  async getAppData(key, defaultValue = null) {
    const db = await this.init();
    
    try {
      const tx = db.transaction('appData', 'readonly');
      const result = await tx.objectStore('appData').get(key);
      return result ? result.value : defaultValue;
    } catch (error) {
      console.error('Failed to get app data:', error);
      return defaultValue;
    }
  }

  // Database maintenance
  async getStorageUsage() {
    const db = await this.init();
    
    try {
      const stores = ['attendance', 'sessions', 'students', 'syncQueue', 'appData'];
      const usage = {};
      let totalRecords = 0;
      
      for (const storeName of stores) {
        const tx = db.transaction(storeName, 'readonly');
        const count = await tx.objectStore(storeName).count();
        usage[storeName] = count;
        totalRecords += count;
      }
      
      return {
        stores: usage,
        totalRecords,
        estimatedSizeMB: Math.round((totalRecords * 2) / 1024) // Rough estimate
      };
    } catch (error) {
      console.error('Failed to get storage usage:', error);
      return { stores: {}, totalRecords: 0, estimatedSizeMB: 0 };
    }
  }

  async clearAllData() {
    const db = await this.init();
    
    try {
      const stores = ['attendance', 'sessions', 'students', 'syncQueue', 'appData'];
      const tx = db.transaction(stores, 'readwrite');
      
      await Promise.all(stores.map(storeName => tx.objectStore(storeName).clear()));
      await tx.done;
      
      console.log('All offline data cleared');
    } catch (error) {
      console.error('Failed to clear data:', error);
    }
  }

  // Export/Import for debugging
  async exportData() {
    const db = await this.init();
    const data = {};
    
    try {
      const stores = ['attendance', 'sessions', 'students', 'syncQueue', 'appData'];
      
      for (const storeName of stores) {
        const tx = db.transaction(storeName, 'readonly');
        data[storeName] = await tx.objectStore(storeName).getAll();
      }
      
      return data;
    } catch (error) {
      console.error('Failed to export data:', error);
      return {};
    }
  }
}

// Create and export singleton instance
export const offlineStorage = new OfflineStorage();

// Utility functions
export const syncManager = {
  async processSyncQueue(apiClient) {
    const queue = await offlineStorage.getSyncQueue();
    const results = { success: 0, failed: 0, errors: [] };
    
    for (const item of queue) {
      try {
        let response;
        
        switch (item.type) {
          case 'attendance':
            if (item.action === 'create') {
              response = await apiClient.post('/student/attendance/mark', item.data);
              await offlineStorage.markSyncComplete(item.id, { 
                success: true, 
                data: response.data 
              });
              results.success++;
            }
            break;
          
          default:
            console.warn('Unknown sync item type:', item.type);
        }
        
      } catch (error) {
        console.error('Sync failed for item:', item.id, error);
        await offlineStorage.markSyncComplete(item.id, { 
          success: false, 
          error: error.message 
        });
        results.failed++;
        results.errors.push({ itemId: item.id, error: error.message });
      }
    }
    
    return results;
  },

  async getQueueStatus() {
    const queue = await offlineStorage.getSyncQueue();
    const pending = await offlineStorage.getPendingAttendance();
    
    return {
      queueLength: queue.length,
      pendingAttendance: pending.length,
      lastSync: await offlineStorage.getAppData('lastSyncTime'),
      nextSyncIn: await offlineStorage.getAppData('nextSyncTime')
    };
  }
};