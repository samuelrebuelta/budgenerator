import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

if (getApps().length === 0) initializeApp();

export const adminApp = getApp();
export const firestore = getFirestore(adminApp);
export const adminAuth = () => getAuth(adminApp);
