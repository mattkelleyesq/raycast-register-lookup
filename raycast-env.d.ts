/// <reference types="@raycast/api">

/* 🚧 🚧 🚧
 * This file is auto-generated from the extension's manifest.
 * Do not modify manually. Instead, update the `package.json` file.
 * 🚧 🚧 🚧 */

/* eslint-disable @typescript-eslint/ban-types */

type ExtensionPreferences = {
  /** Register JSON - The Execution Register JSON file. If it cannot be read, the extension falls back to register-core.json, then the markdown register, in the vault folder below. */
  "registerPath": string,
  /** Vault Folder - Your vault folder, used for the fallback register files and for resolving relative evidence paths. */
  "vaultPath": string
}

/** Preferences accessible in all the extension's commands */
declare type Preferences = ExtensionPreferences

declare namespace Preferences {
  /** Preferences accessible in the `search-register` command */
  export type SearchRegister = ExtensionPreferences & {}
}

declare namespace Arguments {
  /** Arguments passed to the `search-register` command */
  export type SearchRegister = {
  /** AI-110 */
  "query": string
}
}

