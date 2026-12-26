// Install private in-memory storage before any application store hydrates.
import './fixtures'
import { createRoot } from 'react-dom/client'
import { initializeReview, Review } from './Review'

initializeReview()
createRoot(document.getElementById('root')!).render(<Review />)
