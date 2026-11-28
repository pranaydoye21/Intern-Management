import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, setStoredToken } from '../api/client';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [mustChangePassword, setMustChangePassword] = useState(false);
  const [settings, setSettings] = useState(null);
  const [loading, setLoading] = useState(true);

  const fetchMe = useCallback(async () => {
    try {
      const res = await api.get('/auth/me');
      setUser(res.data.user);
      setMustChangePassword(Boolean(res.data.mustChangePassword));
      setSettings(res.data.settings || null);
    } catch {
      setStoredToken(null);
      setUser(null);
      setMustChangePassword(false);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchMe();

    const onUnauthorized = () => {
      setUser(null);
      setMustChangePassword(false);
    };
    const onPasswordReq = () => {
      setMustChangePassword(true);
    };

    window.addEventListener('auth:unauthorized', onUnauthorized);
    window.addEventListener('auth:password-required', onPasswordReq);
    return () => {
      window.removeEventListener('auth:unauthorized', onUnauthorized);
      window.removeEventListener('auth:password-required', onPasswordReq);
    };
  }, [fetchMe]);

  const login = async (payload) => {
    const res = await api.post('/auth/login', payload);
    setStoredToken(res.data.token);
    setUser(res.data.user);
    setMustChangePassword(Boolean(res.data.mustChangePassword));
    // Load settings after login if ready
    if (!res.data.mustChangePassword) {
      try {
        const me = await api.get('/auth/me');
        setSettings(me.data.settings || null);
      } catch {
        // non-blocking
      }
    }
    return res.data;
  };

  const completePasswordChange = (data) => {
    if (data?.token) setStoredToken(data.token);
    if (data?.user) setUser(data.user);
    setMustChangePassword(false);
  };

  const logout = async () => {
    try {
      await api.post('/auth/logout');
    } catch {
      // ignore logout error
    }
    setStoredToken(null);
    setUser(null);
    setMustChangePassword(false);
    setSettings(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        mustChangePassword,
        settings,
        loading,
        login,
        logout,
        refreshUser: fetchMe,
        completePasswordChange,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
