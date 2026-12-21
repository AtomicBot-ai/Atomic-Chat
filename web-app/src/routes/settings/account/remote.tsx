import { createFileRoute } from '@tanstack/react-router'
import { RemoteModelsPage } from '@/containers/account/remote/RemoteModelsPage'

export const Route = createFileRoute('/settings/account/remote')({
  component: RemoteModelsPage,
})
