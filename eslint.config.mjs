import coreWebVitals from "eslint-config-next/core-web-vitals";
import typescript from "eslint-config-next/typescript";

const eslintConfig = [
  {
    ignores: [".cache/**", ".local/**", ".my-pi/**", "output/**", "test-results/**", "patches/**"],
  },
  ...coreWebVitals,
  ...typescript,
  {
    rules: {
      // React 19 compiler lint rules disabled until existing stateful hooks/refs are refactored.
      "react-hooks/immutability": "off",
      "react-hooks/refs": "off",
      "react-hooks/set-state-in-effect": "off",
    },
  },
];

export default eslintConfig;
