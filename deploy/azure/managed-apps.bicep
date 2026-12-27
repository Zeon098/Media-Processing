targetScope = 'resourceGroup'

@description('Tag of the image built and pushed to the deployment ACR.')
param imageTag string

@description('Azure region for the apps.')
param location string = resourceGroup().location

var suffix = take(uniqueString(subscription().id, resourceGroup().id), 12)
var identityName = 'mf-id-${suffix}'
var keyVaultName = 'mf-kv-${suffix}'
var acrName = 'mf${suffix}'
var storageName = 'mf${take(suffix, 20)}'
var environmentName = 'mf-env-nat-${suffix}'
var redisName = 'mf-redis-${suffix}'
var image = '${acrName}.azurecr.io/mediaflow:${imageTag}'
var frontendImage = '${acrName}.azurecr.io/mediaflow-frontend:${imageTag}'
var keyVaultSecretUri = 'https://${keyVaultName}${az.environment().suffixes.keyvaultDns}/secrets'
var queueNames = [
  'high_priority_queue'
  'high_priority_detection_queue'
  'detection_queue'
  'image_queue'
  'audio_queue'
  'video_queue'
  'celery'
]

resource identity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' existing = {
  name: identityName
}

resource acr 'Microsoft.ContainerRegistry/registries@2023-07-01' existing = {
  name: acrName
}

resource environment 'Microsoft.App/managedEnvironments@2025-07-01' existing = {
  name: environmentName
}

resource redis 'Microsoft.Cache/redisEnterprise@2025-07-01' existing = {
  name: redisName
}

resource api 'Microsoft.App/containerApps@2025-07-01' = {
  name: 'mediaflow-api-prod'
  location: location
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${identity.id}': {}
    }
  }
  properties: {
    managedEnvironmentId: environment.id
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        external: true
        targetPort: 8000
        transport: 'auto'
        allowInsecure: false
        traffic: [
          {
            latestRevision: true
            weight: 100
          }
        ]
      }
      registries: [
        {
          server: '${acr.name}.azurecr.io'
          identity: identity.id
        }
      ]
      secrets: [
        {
          name: 'app-password'
          keyVaultUrl: '${keyVaultSecretUri}/app-password'
          identity: identity.id
        }
        {
          name: 'database-url'
          keyVaultUrl: '${keyVaultSecretUri}/database-url'
          identity: identity.id
        }
        {
          name: 'redis-url'
          keyVaultUrl: '${keyVaultSecretUri}/redis-url'
          identity: identity.id
        }
      ]
    }
    template: {
      containers: [
        {
          name: 'api'
          image: image
          resources: {
            cpu: 1
            memory: '2Gi'
          }
          env: [
            {
              name: 'APP_PASSWORD'
              secretRef: 'app-password'
            }
            {
              name: 'DATABASE_URL'
              secretRef: 'database-url'
            }
            {
              name: 'REDIS_URL'
              secretRef: 'redis-url'
            }
            {
              name: 'DATA_DIR'
              value: '/data'
            }
            {
              name: 'AZURE_STORAGE_ACCOUNT_URL'
              value: 'https://${storageName}.blob.${az.environment().suffixes.storage}'
            }
            {
              name: 'AZURE_CONTAINER'
              value: 'media'
            }
            {
              name: 'AZURE_CLIENT_ID'
              value: identity.properties.clientId
            }
            {
              name: 'WHISPER_MODEL'
              value: 'tiny'
            }
          ]
          volumeMounts: [
            {
              volumeName: 'media-data'
              mountPath: '/data'
            }
          ]
          probes: [
            {
              type: 'Startup'
              tcpSocket: {
                port: 8000
              }
              periodSeconds: 10
              failureThreshold: 30
            }
            {
              type: 'Readiness'
              tcpSocket: {
                port: 8000
              }
              periodSeconds: 10
            }
          ]
        }
      ]
      volumes: [
        {
          name: 'media-data'
          storageType: 'AzureFile'
          storageName: 'media-files'
        }
      ]
      scale: {
        minReplicas: 1
        maxReplicas: 2
        rules: [
          {
            name: 'http-requests'
            http: {
              metadata: {
                concurrentRequests: '20'
              }
            }
          }
        ]
      }
    }
  }
}

resource worker 'Microsoft.App/containerApps@2025-07-01' = {
  name: 'mediaflow-worker-prod'
  location: location
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${identity.id}': {}
    }
  }
  properties: {
    managedEnvironmentId: environment.id
    configuration: {
      activeRevisionsMode: 'Single'
      registries: [
        {
          server: '${acr.name}.azurecr.io'
          identity: identity.id
        }
      ]
      secrets: [
        {
          name: 'app-password'
          keyVaultUrl: '${keyVaultSecretUri}/app-password'
          identity: identity.id
        }
        {
          name: 'database-url'
          keyVaultUrl: '${keyVaultSecretUri}/database-url'
          identity: identity.id
        }
        {
          name: 'redis-url'
          keyVaultUrl: '${keyVaultSecretUri}/redis-url'
          identity: identity.id
        }
        {
          name: 'redis-password'
          keyVaultUrl: '${keyVaultSecretUri}/redis-password'
          identity: identity.id
        }
      ]
    }
    template: {
      terminationGracePeriodSeconds: 300
      containers: [
        {
          name: 'worker'
          image: image
          command: [
            'celery'
          ]
          args: [
            '-A'
            'app.tasks'
            'worker'
            '-Q'
            'high_priority_queue,high_priority_detection_queue,detection_queue,image_queue,audio_queue,video_queue,celery'
            '-c'
            '1'
            '-n'
            'worker@%h'
            '-l'
            'info'
          ]
          resources: {
            cpu: 2
            memory: '4Gi'
          }
          env: [
            {
              name: 'APP_PASSWORD'
              secretRef: 'app-password'
            }
            {
              name: 'DATABASE_URL'
              secretRef: 'database-url'
            }
            {
              name: 'REDIS_URL'
              secretRef: 'redis-url'
            }
            {
              name: 'DATA_DIR'
              value: '/data'
            }
            {
              name: 'AZURE_STORAGE_ACCOUNT_URL'
              value: 'https://${storageName}.blob.${az.environment().suffixes.storage}'
            }
            {
              name: 'AZURE_CONTAINER'
              value: 'media'
            }
            {
              name: 'AZURE_CLIENT_ID'
              value: identity.properties.clientId
            }
            {
              name: 'WHISPER_MODEL'
              value: 'tiny'
            }
          ]
          volumeMounts: [
            {
              volumeName: 'media-data'
              mountPath: '/data'
            }
          ]
        }
      ]
      volumes: [
        {
          name: 'media-data'
          storageType: 'AzureFile'
          storageName: 'media-files'
        }
      ]
      scale: {
        minReplicas: 0
        maxReplicas: 1
        pollingInterval: 30
        cooldownPeriod: 3600
        rules: [
          for queue in queueNames: {
            name: replace(queue, '_', '-')
            custom: {
              type: 'redis'
              metadata: {
                address: '${redis.properties.hostName}:10000'
                listName: queue
                listLength: '1'
                databaseIndex: '0'
                enableTLS: 'true'
              }
              auth: [
                {
                  triggerParameter: 'password'
                  secretRef: 'redis-password'
                }
              ]
            }
          }
        ]
      }
    }
  }
  dependsOn: [
    api
  ]
}

resource frontend 'Microsoft.App/containerApps@2025-07-01' = {
  name: 'mediaflow-frontend-prod'
  location: location
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${identity.id}': {}
    }
  }
  properties: {
    managedEnvironmentId: environment.id
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        external: true
        targetPort: 8080
        transport: 'auto'
        allowInsecure: false
        traffic: [
          {
            latestRevision: true
            weight: 100
          }
        ]
      }
      registries: [
        {
          server: '${acr.name}.azurecr.io'
          identity: identity.id
        }
      ]
      secrets: [
        {
          name: 'app-password'
          keyVaultUrl: '${keyVaultSecretUri}/app-password'
          identity: identity.id
        }
      ]
    }
    template: {
      containers: [
        {
          name: 'frontend'
          image: frontendImage
          resources: {
            cpu: json('0.25')
            memory: '0.5Gi'
          }
          env: [
            {
              name: 'APP_PASSWORD'
              secretRef: 'app-password'
            }
            {
              name: 'API_HOST'
              value: api.name
            }
          ]
          probes: [
            {
              type: 'Startup'
              tcpSocket: {
                port: 8080
              }
              periodSeconds: 10
              failureThreshold: 12
            }
            {
              type: 'Readiness'
              tcpSocket: {
                port: 8080
              }
              periodSeconds: 10
            }
          ]
        }
      ]
      scale: {
        minReplicas: 1
        maxReplicas: 2
        rules: [
          {
            name: 'http-requests'
            http: {
              metadata: {
                concurrentRequests: '50'
              }
            }
          }
        ]
      }
    }
  }
}

output apiUrl string = 'https://${api.properties.configuration.ingress.fqdn}'
output apiContainerAppName string = api.name
output workerContainerAppName string = worker.name
output frontendUrl string = 'https://${frontend.properties.configuration.ingress.fqdn}'
