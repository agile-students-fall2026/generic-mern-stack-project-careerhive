#!/usr/bin/env node
import { mongoDiscussions } from './discussion-store.js'
import { configureAuth } from './auth.js'
import { mongoAccounts } from './account-store.js'
import { configureResetEmail } from './resetEmail.js'
import server from './app.js'

import { connectDatabase, disconnectDatabase } from './db.js'


const port = Number(process.env.PORT || 3000)

const resetDemo =

  process.env.PASSWORD_RESET_DEMO === '1' &&

  process.env.NODE_ENV !== 'production'

let listener

let closing

function close() 

{

  if (!closing) 
    
    {

    closing = (async () => {

      try {

        if (listener?.listening) {

          await new Promise((resolve, reject) => {

            listener.close(error => {

              if (error) reject(error)

              else resolve()

            })

          })

        }

      } 
      
      finally {

        await disconnectDatabase()

        console.log('MongoDB connection closed')

      }

    })()

  }

  return closing
}

async function shutdown() {

  try {

    await close()

  } catch {

    console.error('Server shutdown failed.')

    process.exitCode = 1
  }
}

let startupStage = 'MongoDB connection'


try {

  await connectDatabase()

  console.log('MongoDB connection established')

  startupStage = 'Account authentication'

  await configureAuth(server, {
    store: mongoAccounts,
    secret: process.env.JWT_SECRET,
  })

  startupStage = 'Discussion database'

  await mongoDiscussions.initialize()

  startupStage = 'HTTP server'


  await new Promise((resolve, reject) => {

    const onListen = error => {


      if (error) {

        reject(error)

        return

      }

      resolve()
    }

    listener = resetDemo || process.env.NODE_ENV === 'test'

      ? server.listen(port, '127.0.0.1', onListen)

      : server.listen(port, onListen)

  })

  const actualPort = listener.address().port

  if (resetDemo) {

    server.locals.passwordReset = {

      onlyEmail: 'reset-demo@example.test',

      origin: 'http://127.0.0.1:' + actualPort,

      deliver: url => console.log('Demo password reset link: ' + url),

    }
  } else {

    server.locals.passwordReset = configureResetEmail(process.env)
  }

  console.log(`Server running on port: ${actualPort}`)

  process.once('SIGINT', shutdown)

  process.once('SIGTERM', shutdown)

} catch {

  console.error(`${startupStage} failed. Server startup aborted.`)

  process.exitCode = 1
  
  await shutdown()
}

export { close }

