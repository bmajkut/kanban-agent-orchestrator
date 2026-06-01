/** @type {import('tailwindcss').Config} */
// Paleta inspirowana DESIGN.md w stylu Linear (awesome-design-md): ciemne, gęste, "developer tool".
export default {
  content: ["./web/index.html", "./web/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        bg: {
          DEFAULT: "#0b0b0f",
          elevated: "#16161c",
          panel: "#1c1c24",
          hover: "#23232d",
        },
        border: {
          DEFAULT: "#26262f",
          strong: "#34343f",
        },
        text: {
          DEFAULT: "#e6e6ec",
          muted: "#9a9aa8",
          faint: "#6b6b78",
        },
        accent: {
          DEFAULT: "#7c6cf0",
          hover: "#8e80f3",
        },
        status: {
          idle: "#6b6b78",
          running: "#4cc38a",
          waiting: "#e0a92e",
          exited: "#c4554d",
        },
        prio: {
          low: "#5b8def",
          medium: "#9a9aa8",
          high: "#e0a92e",
          urgent: "#e0574d",
        },
      },
      fontFamily: {
        sans: ["Inter", "system-ui", "sans-serif"],
        mono: ["JetBrains Mono", "ui-monospace", "monospace"],
      },
      fontSize: {
        xs: ["12px", "16px"],
        sm: ["13px", "18px"],
        base: ["14px", "20px"],
      },
    },
  },
  plugins: [],
};
