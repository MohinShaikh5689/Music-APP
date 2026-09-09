import AppTabs from '@/components/app-tabs';

/**
 * The tab bar itself. It lives one level below the root so that pages pushed
 * by the root Stack - the artist page - are real navigation destinations with
 * a back gesture, rather than modals presented on top of a tab.
 */
export default function TabsLayout() {
  return <AppTabs />;
}
