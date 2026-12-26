import { useNavigate } from 'react-router-dom';
import { Compatibility } from '../../ui/Compatibility';

export default function CompatibilityPage() {
  const navigate = useNavigate();
  return <Compatibility onOpenDashboard={() => navigate('/live/gauges')} onConnect={() => navigate('/connect')} />;
}
