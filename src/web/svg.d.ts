/** Importing an image gives its address. */
declare module "*.svg" {
  const url: string;
  export default url;
}
