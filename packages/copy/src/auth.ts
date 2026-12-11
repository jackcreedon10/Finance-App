// Sign in, create account and settings copy. Calm and short.

export const authCopy = {
  appName: "Finance",
  tagline: "See what's safe to spend, in one calm number.",
  email: "Email",
  password: "Password",
  signIn: "Sign in",
  signingIn: "Signing in…",
  createAccount: "Create account",
  creating: "Creating your account…",
  switchToCreate: "New here? Create an account",
  switchToSignIn: "Already have an account? Sign in",
  passwordHint: "At least 8 characters.",
  checkEmail: (email: string) => `We sent a link to ${email}. Tap it to confirm your email, then sign in here.`,
  missingFields: "Please enter your email and password.",
  shortPassword: "Your password needs at least 8 characters.",
  badLogin: "That email and password don't match. Please try again.",
  notConfirmed: "Please confirm your email first. Check your inbox for our link.",
  generic: "We couldn't sign you in right now. Please try again in a moment.",
  notConfigured: "This app isn't connected to its server yet.",
  readOnly: "We can only look at your accounts. We never move money.",
  useDemo: "Use demo account",
  demoNote: "Testing only. Signs in to a demo account with fake bank data.",
} as const;

export const settingsCopy = {
  title: "Settings",
  done: "Done",
  open: "Settings",
  signedInAs: (email: string) => `Signed in as ${email}`,
  signOut: "Sign out",
  signOutConfirm: "Sign out of this iPhone?",
  cancel: "Cancel",
  privacyTitle: "Your data",
  privacyBody:
    "We can only read your accounts. We can't move money, and the assistant never changes anything without your OK. Your bank sign-in stays with your bank and our server, never on this phone.",
} as const;
