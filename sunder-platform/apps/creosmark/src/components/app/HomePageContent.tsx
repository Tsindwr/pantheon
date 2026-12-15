import React, { useEffect, useState } from "react";
import AppShell from "./AppShell";
import { observeCurrentUser } from "../../lib/auth";
import SignInScreen from "../auth/SignInScreen";
import LibraryHomeFromDb from "../library/LibraryHomeFromDb";
import { routes } from "../../lib/routing.ts";
import styles from "./HomePageContent.module.css";

export default function HomePageContent() {
    const [userId, setUserId] = useState<string | null | undefined>(undefined);
    const loading = userId === undefined;
    const isSignedIn = Boolean(userId);

    useEffect(() => observeCurrentUser(user => setUserId(user?.id ?? null)), []);

    return (
        <AppShell
            aside={!isSignedIn ? <SignInScreen /> : null}
            activePath={routes.home()}
            bodyClassName={loading ? styles.authCheckBody : undefined}
            mainClassName={loading ? styles.authCheckMain : undefined}
        >
            {loading ? (
                <div className={styles.authCheckStatus} role="status" aria-live="polite">
                    <span className={styles.authCheckDot} aria-hidden="true" />
                    Checking session
                </div>
            ) : isSignedIn ? (
                <LibraryHomeFromDb key={userId} />
            ) : (
                <section style={{ display: "grid", gap: "1rem" }}>
                    <div
                        style={{
                            borderRadius: "1rem",
                            border: "1px solid rgba(210,178,76,0.16)",
                            background: "rgba(255,255,255,0.03)",
                            padding: "1rem",
                        }}
                    >
                        <div
                            style={{
                                fontSize: "0.72rem",
                                textTransform: "uppercase",
                                letterSpacing: "0.1em",
                                color: "var(--sunder-purple, #8b7cf3)",
                                fontWeight: 800,
                            }}
                        >
                            Welcome
                        </div>
                        <h2 style={{ margin: "0.4rem 0 0" }}>Sign in to access your library</h2>
                        <p style={{ margin: "0.75rem 0 0", color: "rgba(245,247,251,0.72)" }}>
                            Your character sheets, campaigns, and shared roll history will appear here once you are signed in.
                        </p>
                    </div>
                </section>
            )}
        </AppShell>
    );
}
