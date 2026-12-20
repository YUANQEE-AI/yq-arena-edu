package cn.yuanqee.arena.hq.crypto;

import jakarta.persistence.AttributeConverter;
import jakarta.persistence.Converter;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/**
 * Transparent JPA AttributeConverter encrypting String columns with AES-256-GCM before persisting
 * to PostgreSQL and decrypting automatically on entity load.
 */
@Converter
@Component
public class EncryptedStringConverter implements AttributeConverter<String, String> {

    private final DbEncryptionEngine injectedEngine;

    public EncryptedStringConverter() {
        this.injectedEngine = null;
    }

    @Autowired
    public EncryptedStringConverter(DbEncryptionEngine engine) {
        this.injectedEngine = engine;
    }

    private DbEncryptionEngine engine() {
        return injectedEngine != null ? injectedEngine : DbEncryptionEngine.current();
    }

    @Override
    public String convertToDatabaseColumn(String attribute) {
        return engine().encryptString(attribute);
    }

    @Override
    public String convertToEntityAttribute(String dbData) {
        return engine().decryptString(dbData);
    }
}
