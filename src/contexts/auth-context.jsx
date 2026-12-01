import { createContext, useEffect } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'react-toastify';
import { authApi } from '../api';
import usePersistedState from '../hooks/usePersistedState';
import { onSessionChange } from '../utils/session';

const AuthContext = createContext({
    accessToken: '',
    user: {},
    isAuthenticated: false,
    register() { },
    login() { },
    logout() { }
});

export function AuthProvider({ children }) {

    const navigate = useNavigate();

    const [auth, setAuth] = usePersistedState("auth", null);

    // The request functions renew the login token in the background (see utils/request.js).
    // Keep the page up to date, and log the user out if the login can't be renewed.
    useEffect(() => {
        return onSessionChange((session, reason) => {
            setAuth(session);

            if (reason === "expired") {
                // Same toastId as AuthGuard, so the user doesn't see two messages
                toast.info("Your login has expired. Please log in again.", { toastId: "login-required" });
            }
        });
    }, [setAuth]);

    const register = async (userData) => {
        try {
            const result = await authApi.register(userData);

            setAuth(result);

            navigate("/");
        } catch (error) {
            toast.error(error.message);
        }
    };

    const login = async (userData) => {
        try {
            const result = await authApi.login(userData);

            setAuth(result);

            navigate("/");
        } catch (error) {
            toast.error(error.message);
        }
    };

    const logoutAction = async () => {
        try {
            await authApi.logout();
        } catch (error) {
            toast.error(error.message);
        }

        // Clear the local session even if the server request failed
        setAuth(null);
    };


    const contextValue = {
        accessToken: auth?.access_token,
        user: auth?.user,
        isAuthenticated: !!auth,
        register,
        login,
        logout: logoutAction
    };

    return (
        <AuthContext.Provider value={contextValue}>
            {children}
        </AuthContext.Provider>
    );
}

export default AuthContext;