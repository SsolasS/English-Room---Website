import firebaseConfig from '../../firebase-applet-config.json' with {type: 'json'};

export interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  name?: string;
}

type FirebaseAccountLookupResponse = {
  users?: Array<{
    localId?: string;
    email?: string;
    displayName?: string;
  }>;
};

/** Ask Firebase Authentication to validate the client-issued ID token. */
export async function verifyFirebaseIdToken(token: string): Promise<VerifiedFirebaseUser | null> {
  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
    {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({idToken: token}),
    },
  );
  if (!response.ok) return null;

  const payload = (await response.json()) as FirebaseAccountLookupResponse;
  const account = payload.users?.[0];
  if (!account?.localId || !account.email) return null;
  return {uid: account.localId, email: account.email, name: account.displayName};
}
