import { redirect } from 'next/navigation';

export default function LegacyDevtoolsMailRedirect() {
  redirect('/email');
}
