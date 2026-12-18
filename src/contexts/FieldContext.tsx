import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  ReactNode,
} from "react";
import { useLocation } from "react-router-dom";
import axios from "../config/axios";
import { useAuth } from "./AuthContext";
import { errorSummary } from "../lib/errorSummary";

// The projects workspace never uses the legacy field list, so the initial `/fields/` request is
// deferred while the user is on a projects route and sent as soon as any other page is shown.
const PROJECTS_PATH = "/Grovi-cropmonitoring/projects";
export const isProjectsPath = (pathname: string) =>
  pathname === PROJECTS_PATH || pathname.startsWith(`${PROJECTS_PATH}/`);

// FieldProvider sits outside the Router, so the current path is reported to it by <FieldsRouteSync />
// (rendered inside the Router).
const FieldRouteContext = createContext<((pathname: string) => void) | undefined>(undefined);

/** Renders nothing; tells FieldProvider which path is shown. Must be inside the Router. */
export const FieldsRouteSync: React.FC = () => {
  const setPathname = useContext(FieldRouteContext);
  const { pathname } = useLocation();
  useEffect(() => {
    setPathname?.(pathname);
  }, [pathname, setPathname]);
  return null;
};

interface Field {
  id: string;
  name: string;
  user_id: string;
  crop_type?: string;
  variety?: string;
  planting_season?: string;
  planting_date?: string;
  geometry: any; // GeoJSON geometry
  area_m2: number;
  centroid_lat: number;
  centroid_lng: number;
  address?: string;
  address_en?: string; // English address
  thumbnail?: string; // Base64 image data - now included from API
  created_at: string;
}

interface FieldContextType {
  fields: Field[];
  currentField: Field | null;
  isLoading: boolean;
  createField: (fieldData: any) => Promise<Field>;
  updateField: (fieldId: string, fieldData: any) => Promise<Field>;
  deleteField: (fieldId: string) => Promise<void>;
  getField: (fieldId: string) => Promise<Field>;
  setCurrentField: (field: Field | null) => void;
  refreshFields: () => Promise<void>;
  saveThumbnail: (fieldId: string, thumbnailData: string) => Promise<void>;
  getThumbnail: (fieldId: string) => Promise<string | null>;
}

const FieldContext = createContext<FieldContextType | undefined>(undefined);

export const useField = () => {
  const context = useContext(FieldContext);
  if (context === undefined) {
    throw new Error("useField must be used within a FieldProvider");
  }
  return context;
};

interface FieldProviderProps {
  children: ReactNode;
}

export const FieldProvider: React.FC<FieldProviderProps> = ({ children }) => {
  const [fields, setFields] = useState<Field[]>([]);
  const [currentField, setCurrentField] = useState<Field | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const { isAuthenticated, user } = useAuth();
  // The legacy field list belongs to the rice module, which only a system admin may use (the server
  // answers 403 to anyone else): nobody else requests it (SPEC-B addendum 3).
  const canUseFields = isAuthenticated && user?.role === "admin";
  const [pathname, setPathname] = useState(() =>
    typeof window !== "undefined" ? window.location.pathname : ""
  );
  const onProjectsRoute = isProjectsPath(pathname);
  // True once the initial load for the current sign-in has been started; reset on sign-out so the
  // next sign-in loads again (same as before: one load each time canUseFields becomes true).
  const loadedForSession = useRef(false);

  useEffect(() => {
    if (!canUseFields) {
      loadedForSession.current = false;
      return;
    }
    if (onProjectsRoute || loadedForSession.current) return;
    loadedForSession.current = true;
    refreshFields();
  }, [canUseFields, onProjectsRoute]);

  const refreshFields = async () => {
    if (!canUseFields) return;

    try {
      setIsLoading(true);
      const response = await axios.get("/fields/");
      setFields(response.data);
    } catch (error) {
      console.error("Failed to fetch fields:", errorSummary(error));
    } finally {
      setIsLoading(false);
    }
  };

  const createField = async (fieldData: any): Promise<Field> => {
    try {
      const response = await axios.post("/fields/", fieldData);
      const newField = response.data;
      setFields((prev) => [...prev, newField]);
      return newField;
    } catch (error: any) {
      console.error("Failed to create field:", errorSummary(error));
      throw new Error(error.response?.data?.detail || "สร้างแปลงไม่สำเร็จ");
    }
  };

  const updateField = async (
    fieldId: string,
    fieldData: any
  ): Promise<Field> => {
    try {
      const response = await axios.put(`/fields/${fieldId}`, fieldData);
      const updatedField = response.data;
      setFields((prev) =>
        prev.map((field) => (field.id === fieldId ? updatedField : field))
      );
      if (currentField?.id === fieldId) {
        setCurrentField(updatedField);
      }
      return updatedField;
    } catch (error: any) {
      console.error("Failed to update field:", errorSummary(error));
      throw new Error(error.response?.data?.detail || "อัปเดตแปลงไม่สำเร็จ");
    }
  };

  const deleteField = async (fieldId: string): Promise<void> => {
    try {
      await axios.delete(`/fields/${fieldId}`);
      setFields((prev) => prev.filter((field) => field.id !== fieldId));
      if (currentField?.id === fieldId) {
        setCurrentField(null);
      }
    } catch (error: any) {
      console.error("Failed to delete field:", errorSummary(error));
      throw new Error(error.response?.data?.detail || "ลบแปลงไม่สำเร็จ");
    }
  };

  const getField = async (fieldId: string): Promise<Field> => {
    try {
      const response = await axios.get(`/fields/${fieldId}`);
      const field = response.data;
      setCurrentField(field);
      return field;
    } catch (error: any) {
      console.error("Failed to get field:", errorSummary(error));
      throw new Error(error.response?.data?.detail || "ไม่พบข้อมูลแปลง");
    }
  };

  const saveThumbnail = async (
    fieldId: string,
    thumbnailData: string
  ): Promise<void> => {
    try {
      await axios.post(`/fields/${fieldId}/thumbnail`, {
        field_id: fieldId,
        image_data: thumbnailData,
      });
      // Refresh fields to show the new thumbnail in the list
      await refreshFields();
    } catch (error) {
      console.error("Failed to save thumbnail:", errorSummary(error));
    }
  };

  const getThumbnail = async (fieldId: string): Promise<string | null> => {
    try {
      const response = await axios.get(`/fields/${fieldId}/thumbnail`);
      return response.data.image_data;
    } catch (error) {
      console.error("Failed to get thumbnail:", errorSummary(error));
      return null;
    }
  };

  const value = {
    fields,
    currentField,
    isLoading,
    createField,
    updateField,
    deleteField,
    getField,
    setCurrentField,
    refreshFields,
    saveThumbnail,
    getThumbnail,
  };

  return (
    <FieldRouteContext.Provider value={setPathname}>
      <FieldContext.Provider value={value}>{children}</FieldContext.Provider>
    </FieldRouteContext.Provider>
  );
};
