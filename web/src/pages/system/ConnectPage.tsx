import { useNavigate } from 'react-router-dom';
import { Connect } from '../../ui/Connect';

export default function ConnectPage() {
  const navigate = useNavigate();
  return (
    <div className="mx-auto max-w-3xl">
      <Connect onConnected={() => navigate('/system/compatibility')} />
    </div>
  );
}
