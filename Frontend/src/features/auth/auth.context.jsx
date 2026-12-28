import { useEffect, useState } from "react";
import { AuthContext } from "./auth.context.js";
import { getMe } from "./services/auth.api.js";

export const AuthProvider = ({ children }) => {
    const [user, setUser] = useState(null);
    const [loading, setLoading] = useState(true);
    const [sessionError, setSessionError] = useState(null);

    useEffect(() => {
        const controller = new AbortController();
        getMe(controller.signal).then(data => {
            if (controller.signal.aborted) return;
            if (!data?.user?.id) throw new Error("The server didn’t return your user details.");
            setUser(data.user);
        }).catch(error => {
            if (!controller.signal.aborted) setSessionError(error);
        }).finally(() => {
            if (!controller.signal.aborted) setLoading(false);
        });
        return () => controller.abort();
    }, []);

    function updateUser(nextUser) {
        setUser(nextUser);
        setSessionError(null);
    }

    return (
        <AuthContext.Provider value={{ user, setUser: updateUser, loading, sessionError }}>
            {children}
        </AuthContext.Provider>
    );
};
