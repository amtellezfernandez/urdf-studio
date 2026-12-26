import { useEffect } from "react";
import { useThree } from "@react-three/fiber";
import { bindStudioOrbit } from "../../../public/studioViewport.js";

export function StudioOrbitBindings() {
  const controls = useThree(state => state.controls);
  useEffect(() => {
    if (controls) return bindStudioOrbit(controls);
  }, [controls]);
  return null;
}
