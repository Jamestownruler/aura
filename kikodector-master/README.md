# Kikodector

Kikodector is an Expo-based Android app for student attendance using face and palm biometrics. The app connects to Supabase for enrollment and attendance logging, and includes a custom UI for face/palm capture and verification flows.

## Features

- Face enrollment and verification flow
- Palm enrollment and verification flow
- Supabase-backed student and attendance storage
- Android build support with Expo and React Native

## Getting started

1. Install dependencies
   ```bash
   npm install
   ```

   If Expo 57 peer dependency issues show up on your machine, use the bypass installer instead:
   ```powershell
   npm run bypass:install
   ```

2. Start the Metro bundler
   ```bash
   npx expo start
   ```

   If you need the bypass route for local install/build troubleshooting, use:
   ```powershell
   npm run bypass:install
   npx expo start
   ```

3. Run on Android
   ```bash
   npx expo run:android
   ```

   For the EAS build path instead of a local run:
   ```powershell
   npm run eas:build:dev
   ```

## Project structure

- src/app: main app screens and routing
- src/components: reusable UI components
- src/services: Supabase integration helpers
- src/utils: biometric helpers for face and palm processing
- android: native Android project files

## Notes

This repository contains the full source tree needed to build and run the app locally. Native build outputs are intentionally ignored in Git.
