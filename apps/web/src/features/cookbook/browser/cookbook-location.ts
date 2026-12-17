const cookbookLocationChanged: string = 'shadowcook:cookbook-location-changed';

export function pushCookbookLocation(location: string | URL): void {
  window.history.pushState(null, '', location);
  window.dispatchEvent(new Event(cookbookLocationChanged));
}

export function subscribeToCookbookLocation(onChange: () => void): () => void {
  window.addEventListener(cookbookLocationChanged, onChange);
  window.addEventListener('popstate', onChange);
  return (): void => {
    window.removeEventListener(cookbookLocationChanged, onChange);
    window.removeEventListener('popstate', onChange);
  };
}
