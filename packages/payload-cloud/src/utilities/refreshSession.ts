import { CognitoIdentityClient } from '@aws-sdk/client-cognito-identity'
import { S3 } from '@aws-sdk/client-s3'
import { fromCognitoIdentityPool } from '@aws-sdk/credential-providers'
import { IncomingMessage } from 'http'

import { authAsCognitoUser } from './authAsCognitoUser.js'

export type GetStorageClient = () => Promise<{
  identityID: string
  storageClient: S3
}>

const requestTimeout = 120_000

export const refreshSession = async () => {
  const session = await authAsCognitoUser(
    process.env.PAYLOAD_CLOUD_PROJECT_ID || '',
    process.env.PAYLOAD_CLOUD_COGNITO_PASSWORD || '',
  )

  const cognitoIdentity = new CognitoIdentityClient({
    credentials: fromCognitoIdentityPool({
      clientConfig: {
        region: 'us-east-1',
      },
      identityPoolId: process.env.PAYLOAD_CLOUD_COGNITO_IDENTITY_POOL_ID || '',
      logins: {
        [`cognito-idp.us-east-1.amazonaws.com/${process.env.PAYLOAD_CLOUD_COGNITO_USER_POOL_ID}`]:
          session.getIdToken().getJwtToken(),
      },
    }),
  })

  const credentials = await cognitoIdentity.config.credentials()

  // @ts-expect-error - Incorrect AWS types
  const identityID = credentials.identityId

  const storageClient = new S3({
    credentials,
    region: process.env.PAYLOAD_CLOUD_BUCKET_REGION,
    // Bound each request, not the full multipart upload, so a stalled write can't block rollback.
    requestHandler: { requestTimeout, throwOnRequestTimeout: true },
  })

  storageClient.middlewareStack.add(
    (next, { commandName }) =>
      async (args) => {
        const result = await next(args)
        const body = (result.response as { body?: unknown } | undefined)?.body
        if (body instanceof IncomingMessage) {
          const { statusCode } = body
          if (
            statusCode !== undefined &&
            statusCode >= 200 &&
            statusCode < 300 &&
            (commandName === 'GetObjectCommand' || commandName === 'SelectObjectContentCommand')
          ) {
            return result
          }

          // The request handler's timeout ends at headers, before the SDK reads the body.
          const timeout = setTimeout(() => {
            body.destroy(
              Object.assign(new Error('S3 response body timed out'), { name: 'TimeoutError' }),
            )
          }, requestTimeout)
          body.once('close', () => clearTimeout(timeout))
        }
        return result
      },
    { name: 'payloadCloudResponseTimeout', priority: 'low', step: 'deserialize' },
  )

  return {
    identityID,
    session,
    storageClient,
  }
}
