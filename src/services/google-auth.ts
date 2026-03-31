export async function getAuthToken(interactive: boolean = true): Promise<string> {
  return new Promise((resolve, reject) => {
    chrome.identity.getAuthToken({ interactive }, (token) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else if (!token) {
        reject(new Error('No token received'));
      } else {
        resolve(token);
      }
    });
  });
}

export async function revokeToken(): Promise<void> {
  try {
    const token = await getAuthToken(false);
    await fetch(`https://accounts.google.com/o/oauth2/revoke?token=${token}`);
    return new Promise((resolve) => {
      chrome.identity.removeCachedAuthToken({ token }, resolve);
    });
  } catch {
    // Token may not exist
  }
}
