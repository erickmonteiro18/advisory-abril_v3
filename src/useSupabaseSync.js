import { useEffect, useRef, useCallback, useState } from 'react'
import { supabase, isSupabaseConfigured } from './supabaseClient'

const DEBOUNCE_MS = 1500

export function useSupabaseLogin() {
  const [supabaseReady, setSupabaseReady] = useState(false)

  useEffect(() => {
    if (!isSupabaseConfigured()) return
    // Test connection
    supabase.from('users').select('id').limit(1).then(({ error }) => {
      setSupabaseReady(!error)
    })
  }, [])

  const loginWithSupabase = useCallback(async (nome, senha) => {
    if (!isSupabaseConfigured()) return null
    try {
      const { data, error } = await supabase
        .from('users')
        .select('id, nome, perfil')
        .eq('nome', nome)
        .eq('senha', senha)
        .eq('ativo', true)
        .single()
      if (error || !data) return null
      return data
    } catch {
      return null
    }
  }, [])

  return { supabaseReady, loginWithSupabase }
}

export function useSupabaseSync(stateToSave, onRemoteUpdate) {
  const saveTimer = useRef(null)
  const skipNext = useRef(false)
  const [connected, setConnected] = useState(false)
  const [lastSaved, setLastSaved] = useState(null)
  const initialized = useRef(false)

  // Load initial state from Supabase
  useEffect(() => {
    if (!isSupabaseConfigured()) return
    async function load() {
      try {
        const { data, error } = await supabase
          .from('app_state')
          .select('state')
          .eq('id', 1)
          .single()

        if (error && error.code === 'PGRST116') {
          // No row yet — create it
          await supabase.from('app_state').insert({ id: 1, state: stateToSave })
        } else if (data?.state && onRemoteUpdate) {
          onRemoteUpdate(data.state)
        }
        setConnected(true)
        initialized.current = true
      } catch (err) {
        console.warn('Supabase not connected:', err.message)
      }
    }
    load()
  }, [])

  // Realtime subscription
  useEffect(() => {
    if (!isSupabaseConfigured()) return
    const channel = supabase
      .channel('app_state_sync')
      .on('postgres_changes', {
        event: 'UPDATE',
        schema: 'public',
        table: 'app_state',
        filter: 'id=eq.1',
      }, (payload) => {
        if (skipNext.current) { skipNext.current = false; return }
        if (payload.new?.state && onRemoteUpdate) {
          onRemoteUpdate(payload.new.state)
        }
      })
      .subscribe()

    return () => { supabase.removeChannel(channel) }
  }, [onRemoteUpdate])

  // Debounced save
  const saveToSupabase = useCallback(async (state) => {
    if (!isSupabaseConfigured() || !connected) return
    try {
      skipNext.current = true
      await supabase
        .from('app_state')
        .update({ state, updated_at: new Date().toISOString() })
        .eq('id', 1)
      setLastSaved(new Date())
    } catch (err) {
      console.warn('Save error:', err.message)
    }
  }, [connected])

  // Auto-save on state change (debounced)
  useEffect(() => {
    if (!initialized.current || !connected) return
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => saveToSupabase(stateToSave), DEBOUNCE_MS)
    return () => { if (saveTimer.current) clearTimeout(saveTimer.current) }
  }, [stateToSave, saveToSupabase, connected])

  return { connected, lastSaved }
}
