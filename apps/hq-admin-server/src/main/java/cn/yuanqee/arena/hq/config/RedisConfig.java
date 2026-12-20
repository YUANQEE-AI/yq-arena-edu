package cn.yuanqee.arena.hq.config;

import cn.yuanqee.arena.hq.service.RedisMiddlewareService;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.data.redis.listener.ChannelTopic;
import org.springframework.data.redis.listener.RedisMessageListenerContainer;

import java.nio.charset.StandardCharsets;

@Configuration
public class RedisConfig {

    @Bean
    @ConditionalOnProperty(name = "yq.hq.redis-enabled", havingValue = "true", matchIfMissing = true)
    public RedisMessageListenerContainer redisMessageListenerContainer(
            RedisConnectionFactory connectionFactory,
            RedisMiddlewareService redisMiddleware
    ) {
        RedisMessageListenerContainer container = new RedisMessageListenerContainer();
        container.setConnectionFactory(connectionFactory);
        container.addMessageListener(
                (message, pattern) -> {
                    String body = new String(message.getBody(), StandardCharsets.UTF_8);
                    redisMiddleware.onPubSubMessage(body);
                },
                new ChannelTopic(RedisMiddlewareService.CONTROL_CHANNEL)
        );
        return container;
    }
}
