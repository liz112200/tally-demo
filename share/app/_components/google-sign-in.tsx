'use client';

import Script from 'next/script';
import { useEffect, useRef, useState } from 'react';

type Identity = {
  initialize(options: {
    client_id: string;
    nonce: string;
    auto_select: boolean;
    callback: (response: { credential: string }) => void;
  }): void;
  renderButton(element: HTMLElement, options: Record<string, string>): void;
};

export function GoogleSignIn({
  clientId,
  nonce,
  signIn,
}: {
  clientId: string;
  nonce: string;
  signIn: (credential: string) => void;
}) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const mount = useRef<HTMLDivElement>(null);
  const callback = useRef(signIn);
  useEffect(() => {
    callback.current = signIn;
  }, [signIn]);
  useEffect(() => {
    if (!loaded || !mount.current) return;
    const target = mount.current;
    let active = true;
    try {
      const id = (window as Window & { google?: { accounts: { id: Identity } } }).google?.accounts.id;
      if (!id) throw new Error();
      id.initialize({
        client_id: clientId,
        nonce,
        auto_select: false,
        callback: ({ credential }) => {
          if (active) callback.current(credential);
        },
      });
      id.renderButton(target, {
        type: 'standard',
        theme: 'outline',
        size: 'large',
        text: 'continue_with',
        shape: 'rectangular',
      });
    } catch {
      setFailed(true);
    }
    return () => {
      active = false;
      target.replaceChildren();
    };
  }, [loaded, clientId, nonce]);
  return (
    <>
      <Script
        src="https://accounts.google.com/gsi/client"
        onReady={() => setLoaded(true)}
        onError={() => setFailed(true)}
      />
      <div ref={mount} className="google-sign-in" />
      {failed && <small>Google couldn’t load. Request a code instead.</small>}
    </>
  );
}
