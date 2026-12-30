import { createContext, useContext, useEffect, useState } from 'react';
import { CognitoUserPool, CognitoUser, AuthenticationDetails, CognitoUserAttribute } from 'amazon-cognito-identity-js';

const userPoolId = import.meta.env.VITE_USER_POOL_ID;
const clientId = import.meta.env.VITE_CLIENT_ID;
const configured = Boolean(userPoolId && clientId);

const pool = configured ? new CognitoUserPool({ UserPoolId: userPoolId, ClientId: clientId }) : null;
const notConfigured = () => new Error('AWS Cognito is not configured yet. Deploy the AWS stack first.');
const userFor = (email) => new CognitoUser({ Username: email, Pool: pool });
const call = (run) => new Promise((ok, no) => run((err, res) => (err ? no(err) : ok(res))));

export const getToken = () => new Promise((ok, no) => {
  if (!pool) return no(notConfigured());
  const user = pool.getCurrentUser();
  if (!user) return no(new Error('Please sign in again.'));
  user.getSession((err, s) => (err ? no(err) : ok(s.getAccessToken().getJwtToken())));
});

export const actions = {
  register: (email, pw) => pool ? call((cb) => pool.signUp(email, pw, [new CognitoUserAttribute({ Name: 'email', Value: email })], null, cb)) : Promise.reject(notConfigured()),
  verify: (email, code) => pool ? call((cb) => userFor(email).confirmRegistration(code, true, cb)) : Promise.reject(notConfigured()),
  forgot: (email) => pool ? new Promise((ok, no) => userFor(email).forgotPassword({ onSuccess: ok, onFailure: no, inputVerificationCode: ok })) : Promise.reject(notConfigured()),
  reset: (email, code, pw) => pool ? new Promise((ok, no) => userFor(email).confirmPassword(code, pw, { onSuccess: ok, onFailure: no })) : Promise.reject(notConfigured()),
};

const Ctx = createContext();
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }) {
  const [signedIn, setSignedIn] = useState(null);
  useEffect(() => { getToken().then(() => setSignedIn(true), () => setSignedIn(false)); }, []);
  const login = (email, pw) => pool
    ? new Promise((ok, no) =>
        userFor(email).authenticateUser(new AuthenticationDetails({ Username: email, Password: pw }),
          { onSuccess: () => { setSignedIn(true); ok(); }, onFailure: no }))
    : Promise.reject(notConfigured());
  const logout = () => { pool?.getCurrentUser()?.signOut(); setSignedIn(false); };
  return <Ctx.Provider value={{ signedIn, login, logout, configured }}>{children}</Ctx.Provider>;
}
