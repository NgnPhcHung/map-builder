import { createRoot } from 'react-dom/client'
import { MapView } from './MapView.tsx'
import { openStorage } from './store.ts'

const element = document.getElementById('root')
if (element) {
  const root = createRoot(element)
  root.render(<p>Loading the map…</p>)
  // The editor is shown after the load, so an empty map never overwrites the saved one
  void openStorage().then((storage) => root.render(<MapView storage={storage} />))
}
