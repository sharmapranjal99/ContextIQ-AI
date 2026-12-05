import { render } from '@testing-library/react'
import type { ReactElement } from 'react'
import { TooltipProvider } from '@/components/ui/primitives'

export const renderWithProviders = (ui: ReactElement) => render(<TooltipProvider>{ui}</TooltipProvider>)
