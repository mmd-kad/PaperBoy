// The running version, taken from package.json at build time.
import pkg from "../package.json";

export const VERSION: string = pkg.version;
