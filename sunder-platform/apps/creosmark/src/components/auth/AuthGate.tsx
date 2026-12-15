import React, { useEffect, useState } from "react";
import { observeCurrentUser } from "../../lib/auth";

type AuthGateProps = {
    children: React.ReactNode;
    fallback: React.ReactNode;
};

export default function AuthGate({ children, fallback }: AuthGateProps) {
    const [userId, setUserId] = useState<string | null | undefined>(undefined);
    const loading = userId === undefined;
    const isSignedIn = Boolean(userId);

    useEffect(() => observeCurrentUser(user => setUserId(user?.id ?? null)), []);

    if (loading) {
        return <main style={{ padding: "1.5rem" }}>Loading…</main>;
    }

    return isSignedIn ? <React.Fragment key={userId}>{children}</React.Fragment> : <>{fallback}</>;
}