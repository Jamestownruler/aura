/**
 * vision-camera's takePhoto() returns bare absolute paths
 * (/data/user/0/.../file.jpg) while expo-file-system requires a URI with
 * a scheme. Normalize once here; every FileSystem call goes through this.
 */
export const toFileUri = (pathOrUri: string): string => {
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(pathOrUri)) {
    return pathOrUri;
  }
  return `file://${pathOrUri}`;
};
