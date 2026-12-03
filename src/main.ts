import './style.css';
import { MimeographistStudio } from './ui/app';

const appRoot = document.getElementById('app');
if (appRoot) {
  new MimeographistStudio(appRoot);
}
