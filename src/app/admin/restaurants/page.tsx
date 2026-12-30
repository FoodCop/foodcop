import DirectoryAdmin from '@/components/admin/DirectoryAdmin';

export const metadata = { title: 'Restaurant directory · FUZO', robots: { index: false } };

export default function RestaurantsPage() {
  return <DirectoryAdmin />;
}
