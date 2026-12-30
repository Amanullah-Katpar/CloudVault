import axios from 'axios';
import { getToken } from './auth';

const base = import.meta.env.VITE_API_URL || '';

export const api = axios.create({ baseURL: `${base}/api` });
api.interceptors.request.use(async (c) => {
  c.headers.Authorization = `Bearer ${await getToken()}`;
  return c;
});

export const publicApi = axios.create({ baseURL: `${base}/share` });

export const formatBytes = (n) =>
  n < 1024 ? `${n} B`
    : n < 1048576 ? `${(n / 1024).toFixed(1)} KB`
    : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB`
    : `${(n / 1073741824).toFixed(2)} GB`;

export const errorMessage = (e) =>
  e.response?.data?.error || 'Something went wrong. Check your connection and try again.';
