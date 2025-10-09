"use client";

import type { ReactNode } from "react";
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";

// This is the raw data that comes from the backend API
type Data = Record<string, unknown>[];

interface DataContextType {
  data: Record<string, Data>;
  setData: (key: string, data: Data) => void;
  clearData: () => void;
}

const DataContext = createContext<DataContextType | undefined>(undefined);

export function DataProvider({ children }: { children: ReactNode }) {
  const [data, setDataState] = useState<Record<string, Data>>({});

  const setData = useCallback((key: string, newData: Data) => {
    setDataState((prev) => ({ ...prev, [key]: newData }));
  }, []);

  const clearData = useCallback(() => {
    setDataState({});
  }, []);

  const contextValue = useMemo(
    () => ({
      data,
      setData,
      clearData,
    }),
    [data, setData, clearData],
  );

  return (
    <DataContext.Provider value={contextValue}>{children}</DataContext.Provider>
  );
}

export function useData(): DataContextType {
  const context = useContext(DataContext);
  if (!context) {
    throw new Error("useData must be used within a DataProvider");
  }
  return context;
}
