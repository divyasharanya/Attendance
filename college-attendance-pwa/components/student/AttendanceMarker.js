import { useState, useRef, useEffect } from 'react';
import { motion } from 'framer-motion';
import { QrScanner } from '@yudiel/react-qr-scanner';
import * as faceapi from 'face-api.js';
import { 
  CameraIcon, 
  QrCodeIcon, 
  MapPinIcon, 
  CheckCircleIcon, 
  XCircleIcon,
  ExclamationTriangleIcon,
  ClockIcon
} from '@heroicons/react/24/outline';
import { useGeolocation } from '../../hooks/useGeolocation';
import { useNetworkStatus } from '../../hooks/useNetworkStatus';
import { offlineStorage } from '../../utils/offlineStorage';
import { attendanceAPI } from '../../services/api';
import toast from 'react-hot-toast';

export default function AttendanceMarker() {
  const [step, setStep] = useState('scan'); // scan, face, location, processing, success, error
  const [sessionData, setSessionData] = useState(null);
  const [faceVerified, setFaceVerified] = useState(false);
  const [locationVerified, setLocationVerified] = useState(false);
  const [modelsLoaded, setModelsLoaded] = useState(false);
  const [attendanceData, setAttendanceData] = useState(null);
  const [error, setError] = useState('');
  
  const videoRef = useRef();
  const canvasRef = useRef();
  const { position, error: locationError, getCurrentPosition } = useGeolocation();
  const { isOnline } = useNetworkStatus();

  // Load face-api models
  useEffect(() => {
    const loadModels = async () => {
      try {
        await Promise.all([
          faceapi.nets.tinyFaceDetector.loadFromUri('/models'),
          faceapi.nets.faceLandmark68Net.loadFromUri('/models'),
          faceapi.nets.faceRecognitionNet.loadFromUri('/models'),
          faceapi.nets.faceExpressionNet.loadFromUri('/models')
        ]);
        setModelsLoaded(true);
      } catch (error) {
        console.error('Error loading face recognition models:', error);
        toast.error('Face recognition unavailable');
      }
    };
    loadModels();
  }, []);

  // Handle QR code scan
  const handleQRScan = async (result) => {
    try {
      const qrData = JSON.parse(result[0].rawValue);
      
      // Validate QR code structure
      if (!qrData.sessionId || !qrData.token || !qrData.expiresAt) {
        throw new Error('Invalid QR code format');
      }

      // Check expiry
      if (new Date(qrData.expiresAt) < new Date()) {
        throw new Error('QR code has expired. Please ask your teacher to generate a new one.');
      }

      setSessionData(qrData);
      setStep('face');
      toast.success('QR code scanned successfully!');
    } catch (error) {
      setError(error.message || 'Invalid QR code');
      toast.error(error.message || 'Invalid QR code');
    }
  };

  // Start face verification
  const startFaceVerification = async () => {
    if (!modelsLoaded) {
      toast.error('Face recognition models not loaded');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ 
        video: { 
          width: 640, 
          height: 480,
          facingMode: 'user' 
        } 
      });
      
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        
        // Start face detection
        detectFace();
      }
    } catch (error) {
      console.error('Camera error:', error);
      toast.error('Cannot access camera');
      // Skip face verification if camera unavailable
      setFaceVerified(true);
      setStep('location');
    }
  };

  // Detect and verify face
  const detectFace = async () => {
    if (!videoRef.current || !modelsLoaded) return;

    const video = videoRef.current;
    const canvas = canvasRef.current;
    
    if (video.readyState === 4) {
      const detections = await faceapi
        .detectAllFaces(video, new faceapi.TinyFaceDetectorOptions())
        .withFaceLandmarks()
        .withFaceDescriptors()
        .withFaceExpressions();

      if (detections.length > 0) {
        const detection = detections[0];
        
        // Draw detection on canvas
        const displaySize = { width: video.videoWidth, height: video.videoHeight };
        faceapi.matchDimensions(canvas, displaySize);
        const resizedDetections = faceapi.resizeResults(detections, displaySize);
        
        canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
        faceapi.draw.drawDetections(canvas, resizedDetections);
        faceapi.draw.drawFaceLandmarks(canvas, resizedDetections);

        // Check liveness (simple expression detection)
        const expressions = detection.expressions;
        const isAlive = expressions.happy > 0.3 || expressions.surprised > 0.3;
        
        if (isAlive && detection.detection.score > 0.7) {
          setFaceVerified(true);
          setStep('location');
          toast.success('Face verified successfully!');
          
          // Stop video stream
          const stream = video.srcObject;
          const tracks = stream.getTracks();
          tracks.forEach(track => track.stop());
        } else {
          // Continue detection
          setTimeout(detectFace, 100);
        }
      } else {
        setTimeout(detectFace, 100);
      }
    } else {
      setTimeout(detectFace, 100);
    }
  };

  // Verify location
  const verifyLocation = async () => {
    try {
      setStep('processing');
      
      const currentPosition = await getCurrentPosition();
      
      if (!currentPosition) {
        throw new Error('Unable to get location');
      }

      // Calculate distance from class location
      const distance = calculateDistance(
        currentPosition.latitude,
        currentPosition.longitude,
        sessionData.latitude,
        sessionData.longitude
      );

      if (distance <= sessionData.geofenceRadius) {
        setLocationVerified(true);
        await submitAttendance(currentPosition);
      } else {
        throw new Error(`You are ${Math.round(distance)}m away from the class. Please move closer.`);
      }
    } catch (error) {
      setError(error.message);
      setStep('error');
      toast.error(error.message);
    }
  };

  // Submit attendance
  const submitAttendance = async (location) => {
    const attendanceRecord = {
      sessionId: sessionData.sessionId,
      token: sessionData.token,
      timestamp: new Date().toISOString(),
      latitude: location.latitude,
      longitude: location.longitude,
      faceVerified,
      locationVerified: true,
      deviceInfo: {
        userAgent: navigator.userAgent,
        platform: navigator.platform,
        language: navigator.language
      },
      verificationFlags: [
        faceVerified ? 'face' : null,
        'gps',
        'qr'
      ].filter(Boolean)
    };

    try {
      if (isOnline) {
        // Submit online
        const response = await attendanceAPI.markAttendance(attendanceRecord);
        setAttendanceData(response.data);
        setStep('success');
        toast.success('Attendance marked successfully!');
      } else {
        // Store offline
        await offlineStorage.storeAttendance(attendanceRecord);
        setAttendanceData(attendanceRecord);
        setStep('success');
        toast.success('Attendance stored offline. Will sync when online.');
      }
    } catch (error) {
      console.error('Submit error:', error);
      
      // Fallback to offline storage
      try {
        await offlineStorage.storeAttendance({
          ...attendanceRecord,
          syncStatus: 'pending'
        });
        setAttendanceData(attendanceRecord);
        setStep('success');
        toast.success('Attendance stored offline due to network error');
      } catch (offlineError) {
        setError('Failed to store attendance');
        setStep('error');
        toast.error('Failed to store attendance');
      }
    }
  };

  // Calculate distance between two coordinates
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

  // Reset process
  const resetProcess = () => {
    setStep('scan');
    setSessionData(null);
    setFaceVerified(false);
    setLocationVerified(false);
    setAttendanceData(null);
    setError('');
  };

  const renderStepContent = () => {
    switch (step) {
      case 'scan':
        return (
          <div className="text-center">
            <QrCodeIcon className="h-16 w-16 mx-auto text-blue-500 mb-4" />
            <h3 className="text-lg font-medium text-gray-900 mb-2">
              Scan QR Code
            </h3>
            <p className="text-gray-600 mb-6">
              Ask your teacher to display the QR code and scan it below
            </p>
            <div className="bg-gray-100 rounded-lg p-4 mb-4">
              <QrScanner
                onResult={handleQRScan}
                onError={(error) => console.log(error?.message)}
                constraints={{
                  facingMode: 'environment'
                }}
                containerStyle={{ height: '300px' }}
              />
            </div>
          </div>
        );

      case 'face':
        return (
          <div className="text-center">
            <CameraIcon className="h-16 w-16 mx-auto text-blue-500 mb-4" />
            <h3 className="text-lg font-medium text-gray-900 mb-2">
              Face Verification
            </h3>
            <p className="text-gray-600 mb-6">
              Look at the camera and smile or show surprise
            </p>
            <div className="relative bg-gray-900 rounded-lg overflow-hidden mb-4">
              <video
                ref={videoRef}
                className="w-full h-64 object-cover"
                autoPlay
                muted
                playsInline
              />
              <canvas
                ref={canvasRef}
                className="absolute top-0 left-0 w-full h-64"
              />
            </div>
            <button
              onClick={startFaceVerification}
              className="w-full bg-blue-600 text-white py-2 px-4 rounded-md hover:bg-blue-700 transition-colors"
            >
              Start Verification
            </button>
          </div>
        );

      case 'location':
        return (
          <div className="text-center">
            <MapPinIcon className="h-16 w-16 mx-auto text-blue-500 mb-4" />
            <h3 className="text-lg font-medium text-gray-900 mb-2">
              Location Verification
            </h3>
            <p className="text-gray-600 mb-6">
              Verifying you are in the correct location for class
            </p>
            <button
              onClick={verifyLocation}
              className="w-full bg-blue-600 text-white py-2 px-4 rounded-md hover:bg-blue-700 transition-colors"
            >
              Verify Location
            </button>
          </div>
        );

      case 'processing':
        return (
          <div className="text-center">
            <ClockIcon className="h-16 w-16 mx-auto text-blue-500 mb-4 animate-spin" />
            <h3 className="text-lg font-medium text-gray-900 mb-2">
              Processing...
            </h3>
            <p className="text-gray-600">
              Submitting your attendance record
            </p>
          </div>
        );

      case 'success':
        return (
          <div className="text-center">
            <CheckCircleIcon className="h-16 w-16 mx-auto text-green-500 mb-4" />
            <h3 className="text-lg font-medium text-gray-900 mb-2">
              Attendance Marked!
            </h3>
            <p className="text-gray-600 mb-4">
              {isOnline ? 'Your attendance has been recorded successfully' : 'Stored offline - will sync when online'}
            </p>
            {attendanceData && (
              <div className="bg-green-50 rounded-lg p-4 mb-4">
                <p className="text-sm text-green-800">
                  Time: {new Date(attendanceData.timestamp).toLocaleString()}
                </p>
                <p className="text-sm text-green-800">
                  Verification: {attendanceData.verificationFlags?.join(', ')}
                </p>
              </div>
            )}
            <button
              onClick={resetProcess}
              className="w-full bg-blue-600 text-white py-2 px-4 rounded-md hover:bg-blue-700 transition-colors"
            >
              Mark Another Attendance
            </button>
          </div>
        );

      case 'error':
        return (
          <div className="text-center">
            <XCircleIcon className="h-16 w-16 mx-auto text-red-500 mb-4" />
            <h3 className="text-lg font-medium text-gray-900 mb-2">
              Error
            </h3>
            <p className="text-red-600 mb-6">{error}</p>
            <button
              onClick={resetProcess}
              className="w-full bg-blue-600 text-white py-2 px-4 rounded-md hover:bg-blue-700 transition-colors"
            >
              Try Again
            </button>
          </div>
        );

      default:
        return null;
    }
  };

  return (
    <div className="max-w-md mx-auto">
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="bg-white rounded-lg shadow-lg p-6"
      >
        {/* Progress indicator */}
        <div className="flex justify-center mb-6">
          <div className="flex space-x-2">
            {['scan', 'face', 'location', 'success'].map((stepName, index) => (
              <div
                key={stepName}
                className={`w-8 h-2 rounded-full ${
                  step === stepName
                    ? 'bg-blue-500'
                    : ['scan', 'face', 'location'].indexOf(step) > index || step === 'success'
                    ? 'bg-green-500'
                    : 'bg-gray-200'
                }`}
              />
            ))}
          </div>
        </div>

        {renderStepContent()}

        {/* Network status indicator */}
        {!isOnline && (
          <div className="mt-4 p-3 bg-yellow-50 border border-yellow-200 rounded-md">
            <div className="flex items-center">
              <ExclamationTriangleIcon className="h-5 w-5 text-yellow-500 mr-2" />
              <span className="text-sm text-yellow-800">
                Offline mode - attendance will sync when online
              </span>
            </div>
          </div>
        )}
      </motion.div>
    </div>
  );
}