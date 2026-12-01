import { useCallback, useState } from "react";

export default function usePersistedState(key, initialState) {
    const [state, setState] = useState(() => {
        const persistedState = localStorage.getItem(key);

        if (persistedState) {
            return JSON.parse(persistedState);
        }
        return initialState;
    });

    // useCallback keeps the same function between renders, so it can be used inside useEffect
    const setPersistedState = useCallback((value) => {
        setState(currentState => {
            const resultState = typeof value === "function" ? value(currentState) : value;

            localStorage.setItem(key, JSON.stringify(resultState));

            return resultState;
        });
    }, [key]);

    return [state, setPersistedState];
}