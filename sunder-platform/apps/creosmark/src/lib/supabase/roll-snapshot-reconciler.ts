// Snapshot reconciliation: never treat Broadcast content as roll data.
type SnapshotOptions<T> = {
    read: () => Promise<T[]>;
    onSnapshot: (items: T[]) => void;
    onError: (error: unknown) => void;
};
export function createRollSnapshotReconciler<T>({read,onSnapshot,onError}: SnapshotOptions<T>) {
    let active=true, generation=0, reading=false, pending=false;
    async function refresh() {
        if(!active) return;
        pending=true;
        if(reading) return;
        reading=true;
        try {
            while(active && pending) {
                pending=false;
                const epoch=generation;
                try {
                    const rows=await read();
                    if(active && epoch===generation && !pending) onSnapshot(rows);
                } catch(error) {
                    if(active && epoch===generation && !pending) {
                        onSnapshot([]);
                        onError(error);
                    }
                }
            }
        } finally { reading=false; }
    }
    function invalidateIdentity() {
        generation++;
        pending=false;
        if(active) onSnapshot([]);
    }
    function stop() { active=false; generation++; pending=false; }
    return {refresh,invalidateIdentity,stop};
}
