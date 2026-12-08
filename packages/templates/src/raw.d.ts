// Vite (electron-vite and Vitest) imports a file's text with the `?raw` suffix.
declare module "*.md?raw" {
  const text: string;
  export default text;
}
