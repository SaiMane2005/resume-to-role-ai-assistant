import { Navigate, useLocation } from "react-router";
import { useAuth } from "../hooks/useAuth";

const Protected = ({ children }) => {
    const { loading, user, sessionError } = useAuth();
    const { pathname } = useLocation();

    if (loading) {
        return (<main><h1>Loading...</h1></main>);
    }

    if (!user) {
        const message = sessionError?.code === "SIGN_IN_REQUIRED" ? undefined : sessionError?.message;
        return <Navigate to="/login" replace state={{ message, returnTo: pathname }} />;
    }

    return children;
};

export default Protected
