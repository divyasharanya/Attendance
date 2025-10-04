// College Attendance PWA Service Worker
// Handles offline functionality, caching, and background sync

const CACHE_NAME = 'college-attendance-v1';
const API_CACHE = 'api-cache-v1';
const STATIC_CACHE = 'static-cache-v1';

// Files to cache immediately on install
const STATIC_ASSETS = [
  '/',
  '/manifest.json',
  '/offline.html',
  '/icons/icon-192x192.png',
  '/icons/icon-512x512.png',
  // Face recognition models
  '/models/tiny_face_detector_model-weights_manifest.json',
  '/models/face_landmark_68_model-weights_manifest.json',
  '/models/face_recognition_model-weights_manifest.json',
  '/models/face_expression_model-weights_manifest.json'
];

// API endpoints that can be cached
const CACHEABLE_APIS = [
  '/api/student/profile',
  '/api/student/attendance/history',
  '/api/teacher/subjects',
  '/api/admin/stats'
];

// Install event - cache essential resources
self.addEventListener('install', event => {
  console.log('Service Worker: Installing');
  
  event.waitUntil(
    Promise.all([
      caches.open(STATIC_CACHE).then(cache => {
        console.log('Service Worker: Caching static assets');
        return cache.addAll(STATIC_ASSETS.map(url => new Request(url, { cache: 'reload' })));
      }),
      caches.open(API_CACHE).then(cache => {
        console.log('Service Worker: API cache initialized');
        return cache;
      })
    ]).then(() => {
      console.log('Service Worker: Installation complete');
      // Force activation of new service worker
      return self.skipWaiting();
    }).catch(error => {
      console.error('Service Worker: Installation failed', error);
    })
  );
});

// Activate event - clean up old caches
self.addEventListener('activate', event => {
  console.log('Service Worker: Activating');
  
  event.waitUntil(
    Promise.all([
      // Clean up old caches
      caches.keys().then(cacheNames => {
        return Promise.all(
          cacheNames.map(cacheName => {
            if (cacheName !== CACHE_NAME && 
                cacheName !== API_CACHE && 
                cacheName !== STATIC_CACHE) {
              console.log('Service Worker: Deleting old cache', cacheName);
              return caches.delete(cacheName);
            }
          })
        );
      }),
      // Take control of all pages
      self.clients.claim()
    ]).then(() => {
      console.log('Service Worker: Activation complete');
    })
  );
});

// Fetch event - handle all network requests
self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);
  
  // Skip non-GET requests and chrome-extension requests
  if (request.method !== 'GET' || url.protocol === 'chrome-extension:') {
    return;
  }
  
  // Handle API requests
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(handleApiRequest(request));
    return;
  }
  
  // Handle static assets and pages
  event.respondWith(handleStaticRequest(request));
});

// Handle API requests with network-first strategy
async function handleApiRequest(request) {
  const url = new URL(request.url);
  const isAttendancePost = url.pathname === '/api/student/attendance/mark' && request.method === 'POST';
  
  try {
    // For attendance marking, always try network first
    if (isAttendancePost) {
      const response = await fetch(request);
      return response;
    }
    
    // For other APIs, try network first, fallback to cache
    const networkResponse = await fetch(request);
    
    // Cache successful responses for cacheable APIs
    if (networkResponse.ok && CACHEABLE_APIS.some(api => url.pathname.startsWith(api))) {
      const cache = await caches.open(API_CACHE);
      cache.put(request, networkResponse.clone());
    }
    
    return networkResponse;
    
  } catch (error) {
    console.log('Service Worker: Network failed for API request', error);
    
    // If network fails and it's not a POST request, try cache
    if (request.method === 'GET') {
      const cachedResponse = await caches.match(request);
      if (cachedResponse) {
        console.log('Service Worker: Serving cached API response');
        return cachedResponse;
      }
    }
    
    // Return offline response for attendance marking failures
    if (isAttendancePost) {
      return new Response(JSON.stringify({
        offline: true,
        message: 'Stored offline, will sync when online'
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    
    // Generic API error response
    return new Response(JSON.stringify({
      error: 'Network unavailable',
      offline: true
    }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' }
    });
  }
}

// Handle static requests with cache-first strategy
async function handleStaticRequest(request) {
  try {
    // Try cache first
    const cachedResponse = await caches.match(request);
    if (cachedResponse) {
      return cachedResponse;
    }
    
    // If not in cache, try network
    const networkResponse = await fetch(request);
    
    // Cache successful responses
    if (networkResponse.ok) {
      const cache = await caches.open(STATIC_CACHE);
      cache.put(request, networkResponse.clone());
    }
    
    return networkResponse;
    
  } catch (error) {
    console.log('Service Worker: Network failed for static request', error);
    
    // Return offline page for navigation requests
    if (request.mode === 'navigate') {
      const offlineResponse = await caches.match('/offline.html');
      return offlineResponse || new Response('Offline', { status: 503 });
    }
    
    // Return generic error for other requests
    return new Response('Network error', { 
      status: 503,
      statusText: 'Service Unavailable'
    });
  }
}

// Background sync for attendance data
self.addEventListener('sync', event => {
  if (event.tag === 'attendance-sync') {
    console.log('Service Worker: Background sync triggered');
    event.waitUntil(syncAttendanceData());
  }
});

// Sync attendance data with server
async function syncAttendanceData() {
  try {
    // Get offline storage data
    const db = await openIndexedDB();
    const pendingAttendance = await getPendingAttendance(db);
    
    console.log(`Service Worker: Syncing ${pendingAttendance.length} attendance records`);
    
    for (const record of pendingAttendance) {
      try {
        const response = await fetch('/api/student/attendance/mark', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${record.token}`
          },
          body: JSON.stringify(record.data)
        });
        
        if (response.ok) {
          await markSyncComplete(db, record.id);
          console.log('Service Worker: Synced attendance record', record.id);
        }
        
      } catch (error) {
        console.error('Service Worker: Failed to sync record', record.id, error);
      }
    }
    
    // Notify all clients about sync completion
    const clients = await self.clients.matchAll();
    clients.forEach(client => {
      client.postMessage({
        type: 'SYNC_COMPLETE',
        synced: pendingAttendance.length
      });
    });
    
  } catch (error) {
    console.error('Service Worker: Sync failed', error);
  }
}

// IndexedDB helpers
function openIndexedDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('CollegeAttendanceDB', 1);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function getPendingAttendance(db) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(['syncQueue'], 'readonly');
    const store = transaction.objectStore('syncQueue');
    const index = store.index('status');
    const request = index.getAll('pending');
    
    request.onsuccess = () => {
      const pendingItems = request.result.filter(item => item.type === 'attendance');
      resolve(pendingItems);
    };
    request.onerror = () => reject(request.error);
  });
}

function markSyncComplete(db, syncId) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(['syncQueue'], 'readwrite');
    const store = transaction.objectStore('syncQueue');
    const request = store.get(syncId);
    
    request.onsuccess = () => {
      const item = request.result;
      if (item) {
        item.status = 'synced';
        item.syncedAt = new Date().toISOString();
        store.put(item);
      }
      resolve();
    };
    request.onerror = () => reject(request.error);
  });
}

// Push notifications for attendance reminders
self.addEventListener('push', event => {
  const options = {
    body: 'Don\\'t forget to mark your attendance!',
    icon: '/icons/icon-192x192.png',
    badge: '/icons/icon-96x96.png',
    vibrate: [100, 50, 100],
    data: {
      dateOfArrival: Date.now(),
      primaryKey: 'attendance-reminder'
    },
    actions: [
      {
        action: 'mark-attendance',
        title: 'Mark Attendance',
        icon: '/icons/attendance-icon.png'
      },
      {
        action: 'close',
        title: 'Close',
        icon: '/icons/close-icon.png'
      }
    ]
  };

  if (event.data) {
    const payload = event.data.json();
    options.body = payload.body || options.body;
    options.title = payload.title || 'Attendance Reminder';
  }

  event.waitUntil(
    self.registration.showNotification('College Attendance', options)
  );
});

// Handle notification clicks
self.addEventListener('notificationclick', event => {
  event.notification.close();

  if (event.action === 'mark-attendance') {
    event.waitUntil(
      clients.openWindow('/student/attendance')
    );
  } else if (event.action === 'close') {
    // Just close the notification
    return;
  } else {
    // Default action - open the app
    event.waitUntil(
      clients.openWindow('/')
    );
  }
});

// Message handling from main thread
self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
  
  if (event.data && event.data.type === 'SYNC_ATTENDANCE') {
    // Trigger immediate sync
    syncAttendanceData();
  }
  
  if (event.data && event.data.type === 'CACHE_INVALIDATE') {
    // Clear specific cache
    const { cacheName } = event.data;
    caches.delete(cacheName);
  }
});

// Periodic background sync (when supported)
self.addEventListener('periodicsync', event => {
  if (event.tag === 'attendance-sync') {
    event.waitUntil(syncAttendanceData());
  }
});

// Network state change handling
self.addEventListener('online', event => {
  console.log('Service Worker: Device came online');
  
  // Trigger sync when coming online
  syncAttendanceData();
  
  // Notify clients
  self.clients.matchAll().then(clients => {
    clients.forEach(client => {
      client.postMessage({ type: 'ONLINE' });
    });
  });
});

self.addEventListener('offline', event => {
  console.log('Service Worker: Device went offline');
  
  // Notify clients
  self.clients.matchAll().then(clients => {
    clients.forEach(client => {
      client.postMessage({ type: 'OFFLINE' });
    });
  });
});

// Error handling
self.addEventListener('error', event => {
  console.error('Service Worker: Global error', event.error);
});

self.addEventListener('unhandledrejection', event => {
  console.error('Service Worker: Unhandled promise rejection', event.reason);
});

console.log('Service Worker: Script loaded');